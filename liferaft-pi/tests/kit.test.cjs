"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { parse, fresh, change, selection, budget } = require("../web/static/kit.js");
const raw = {
  version: 1, storage: { capacity: 1000, free: 600, reserve: 100, other: 20 },
  resources: [
    { id: "a", title: "Example <book>", goal: "learn", provider: "kiwix", local: 200, network: 190, work: 10, retention: 55 },
    { id: "b", title: "Sample region", goal: "maps", provider: "pmtiles", local: 0, network: 0, work: 10, retention: 0 },
    { id: "c", title: "Course", goal: "learn", provider: "kolibri", local: null, network: null, work: null, retention: null },
  ],
  areas: [
    { name: "Red", radius: 10, unit: "mi", resource: "b" },
    { name: "Blue", radius: 25, unit: "km", resource: "b" },
    { name: "Green", radius: 5, unit: "mi", resource: null },
  ],
};
const snapshot = input => parse(JSON.stringify(input));
const s = snapshot(raw);
const set = (d, k, v, on = true) => change(s, d, k, v, on);
test("bounded snapshot rejects malformed, sensitive and unsupported fields", () => {
  assert.throws(() => parse(" ".repeat(131073)));
  for (const bad of [
    x => x.version++, x => x.areas[0].unit = "m", x => x.areas[0].radius = 251,
    x => x.areas[0].resource = "a", x => x.areas[0].address = "example",
    x => x.areas = Array(25).fill(x.areas[0]), x => x.resources = Array(97).fill(x.resources[0]),
    x => x.resources[0].id = "b", x => x.resources[0].provider = "unsupported",
    x => x.resources[0].title = "x".repeat(121), x => x.resources[0].ready = true,
    x => x.storage.free = 1001, x => x.storage.reserve = -1, x => x.resources[0].network = 1.5,
    x => x.resources[0].local = 2 ** 53, x => x.resources[2].local = 0,
  ]) { const y = structuredClone(raw); bad(y); assert.throws(() => snapshot(y)); }
});
test("suggestions never select or approve, invalid choices rejected", () => {
  const start = fresh(), d = set(start, "goals", "learn");
  assert.deepEqual(start, fresh());
  assert.equal(selection(s, d).rows.length, 0);
  for (const [field, value] of [["notices","a"],["areas",4],["picks","b"],["step",-1],["approve",true]])
    assert.throws(() => set(d, field, value));
  assert.throws(() => set(set(d, "picks", "c"), "notices", "c"));
});
test("two areas share one resource, removing last reference clears preference", () => {
  let d = set(set(set(fresh(), "areas", 0), "areas", 1), "notices", "b");
  assert.equal(selection(s, d).rows.length, 1);
  assert.equal(budget(s, d).left, 470n);
  d = set(d, "areas", 0, false);
  assert.deepEqual(d.notices, ["b"]);
  d = set(d, "areas", 1, false);
  assert.deepEqual(d.notices, []);
});
test("additional retention and workspace counted, network separate, unknown stays unresolved", () => {
  const d = set(fresh(), "picks", "a");
  const b = budget(s, d);
  assert.equal(b.left, 215n); assert.equal(b.network, 190n); assert.ok(b.complete);
  assert.equal(budget(s, set(set(d,"areas",2), "picks","c")).unknown, 2);
  const x = structuredClone(s); x.storage.free = null;
  assert.equal(budget(x,d).left, null);
  x.storage.free = 1; x.storage.other = null;
  assert.equal(budget(x,d).complete, false); assert.ok(budget(x,d).left < 0n);
  x.storage.other = Number.MAX_SAFE_INTEGER;
  assert.equal(budget(snapshot(x),d).left, -9007199254741355n);
});
class Element {
  constructor(tag) { this.tag = tag; this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(k,v) { this[k] = v; }
  focus() { this.focused = true; }
  remove() { this.removed = true; }
  all() { return [this,...this.children.flatMap(c => c.all())]; }
}
const script = fs.readFileSync(require.resolve("../web/static/kit.js"),"utf8");
function start(raw) {
  const root = new Element("div"), data = new Element("script"), events = {};
  data.textContent = raw;
  const document = { getElementById: id => id === "kit" ? root : data, createElement: t => new Element(t) };
  vm.runInNewContext(script, {document, addEventListener: (k, f) => events[k] = f});
  assert.ok(data.removed);
  return {root, events};
}
test("browser entry, choose, review and edit stay local, pagehide discards draft", () => {
  const { root, events } = start(JSON.stringify(s));
  const find = t => root.all().find(n => n.textContent === t);
  const tick = i => {
    const input = root.all().filter(n => n.type === "checkbox")[i];
    input.checked = true; input.onchange();
  };
  tick(1); find("Continue to Areas").onclick();
  tick(0); tick(1); find("Continue to Resources").onclick();
  assert.ok(find("Suggested · Example <book>")); tick(0);
  assert.ok(find("205 B left after plan"));
  find("Continue to Review").onclick();
  assert.ok(find("4 of 4 · Review").focused); tick(0);
  find("Back").onclick(); find("Continue to Review").onclick();
  assert.ok(root.all().find(n => n.type === "checkbox").checked);
  events.pagehide(); assert.equal(root.children.length, 0);
  events.pageshow({persisted:true}); assert.match(root.textContent,/cleared/);
});
test("missing owner data fails closed, native template is read-only", () => {
  assert.match(start("{}").root.textContent,/unavailable/);
  const html = fs.readFileSync(__dirname+"/../web/templates/owner/kit.html","utf8");
  assert.match(html,/kit \| tojson/); assert.match(html,/owner\/base.html/);
  assert.doesNotMatch(html+script, /innerHTML|fetch\(|localStorage|sessionStorage|XMLHttpRequest|<form|\/setup\/save|sendBeacon|https?:/);
});
test("comparison labels, dismiss and keyboard focus return preserve selection", () => {
  class Dialog extends Element {
    showModal() { this.open = true; }
    close() { this.open = false; this.onclose(); }
  }
  const root = new Element("div");
  const document = {createElement: t => t === "dialog" ? new Dialog(t) : new Element(t)};
  const module = {exports:{}};
  vm.runInNewContext(script, {module,document});
  module.exports.mount(root, s);
  const find = name => root.all().find(e => e.textContent === name);
  find("Continue to Areas").onclick(); find("Continue to Resources").onclick();
  const opener = find("Compare resource sources"), panel = root.all().find(e => e.tag === "dialog");
  opener.isConnected = true;
  const choice = root.all().find(e => e.type === "checkbox");
  choice.checked = true; choice.onchange();
  opener.onclick();
  assert.ok(panel.open); assert.equal(panel["aria-labelledby"],panel.children[0].id);
  assert.ok(find("Close comparison").focused);
  assert.ok(panel.all().some(e => e.textContent === "Example <book>"));
  assert.ok(panel.all().some(e => e.textContent === "Kolibri · metadata only"));
  find("Close comparison").onclick(); assert.ok(opener.focused);
  opener.focused = false; opener.onclick(); panel.close(); assert.ok(opener.focused);
  find("Continue to Review").onclick(); assert.ok(find("215 B left after plan"));
});
test("inline comparison fallback and bounded storage layout", () => {
  const {root} = start(JSON.stringify(s));
  const find = t => root.all().find(n => n.textContent === t);
  find("Continue to Areas").onclick(); find("Continue to Resources").onclick();
  assert.equal(find("Compare resource sources").tag, "summary");
  const css = fs.readFileSync(__dirname+"/../web/static/kit.css", "utf8");
  assert.match(css,/max-height: min\(12rem, 32vh\)/);
  assert.match(css,/body:has\(#kit\) \.mast \{ position: static/);
});

function installedSnapshot() {
  const x = structuredClone(raw);
  x.version = 2;
  x.mapsIncluded = true;
  x.resources.pop();
  for (const r of x.resources) Object.assign(r, {
    installed: r.id === "b" ? 400 : 250, local: 0, network: 0, work: null, retention: null,
    guest: r.id === "b" ? "selected" : "review",
    indexNote: r.id === "b" ? "Place index missing. Build it to search by name." : null,
  });
  return x;
}
test("review ties each area to its checked file without adding installed bytes to new space", () => {
  const data = installedSnapshot(), snapshot2 = snapshot(data);
  const {root} = start(JSON.stringify(data));
  const find = t => root.all().find(n => n.textContent === t);
  const tick = (i,on=true) => {
    const input = root.all().filter(n => n.type === "checkbox")[i];
    input.checked = on; input.onchange();
  };
  find("Continue to Areas").onclick();
  tick(0); tick(1); tick(2);
  find("Continue to Resources").onclick(); tick(0);
  find("Continue to Review").onclick();
  assert.ok(find("Red · 10 mi · Sample region"));
  assert.ok(find("Blue · 25 km · Sample region"));
  assert.ok(find("Green · 5 mi · No map linked"));
  assert.ok(find("Selected files already on Hub · 650 B"));
  assert.ok(find("Working space · Unknown"));
  assert.ok(find("Extra space for the previous copy · Unknown"));
  assert.ok(find("Place index missing. Build it to search by name."));
  assert.ok(find("Selected in Share"));
  assert.ok(find("Awaiting review in Share"));
  assert.equal(find("Review guest choices").href, "/share");
  assert.equal(find("Prepare a regional map").href, "/library/prepare?source=maps");
  const b = budget(snapshot2, {areas:[0,1],picks:["a"]});
  assert.equal(b.need,120n);
  assert.equal(b.complete,false);
  find("Edit areas").onclick(); tick(0,false); tick(1,false);
  find("Continue to Resources").onclick(); find("Continue to Review").onclick();
  assert.ok(find("Selected files already on Hub · 250 B"));
  assert.ok(!find("Selected in Share"));
});
test("skipped areas are not described as empty and inconsistent local evidence is rejected", () => {
  const x = installedSnapshot();
  for (const mutate of [
    r => r.installed = 0, r => r.installed = 2**53, r => r.guest = "published",
    r => r.indexNote = null, r => r.local = 3, r => r.network = 5, r => r.ready = true,
  ]) {
    const bad = structuredClone(x); mutate(bad.resources[1]);
    assert.throws(() => snapshot(bad));
  }
  x.mapsIncluded = false;
  assert.throws(() => snapshot(x));
  x.areas = []; x.resources.pop();
  const {root} = start(JSON.stringify(x));
  root.all().find(n => n.textContent === "Continue to Areas").onclick();
  assert.ok(root.all().some(n => n.textContent?.includes("Area checks skipped")));
  assert.ok(!root.all().some(n => n.textContent?.includes("No saved areas")));
});
test("independent map picks keep place-index notes, sizes and Share choices with the right area", () => {
  const x = installedSnapshot();
  x.resources.push({...x.resources[1], id:"d", title:"Other map", installed:800,
    guest:"outside", indexNote:"Place index detected. Test a local name."});
  x.areas[1].resource = "d";
  const {root} = start(JSON.stringify(x));
  const find = text => root.all().find(n => n.textContent === text);
  find("Continue to Areas").onclick();
  const picks = root.all().filter(n => n.type === "checkbox");
  picks[1].checked = true; picks[1].onchange();
  find("Continue to Resources").onclick(); find("Continue to Review").onclick();
  assert.ok(find("Blue · 25 km · Other map"));
  assert.ok(find("Place index detected. Test a local name."));
  assert.ok(find("Outside guest selection"));
  assert.ok(find("Selected files already on Hub · 800 B"));
  assert.ok(find("Review map files and indexes"));
  assert.ok(!find("Selected in Share") && !find("Place index missing. Build it to search by name."));
  assert.ok(!find("Red · 10 mi · Sample region"));
  assert.ok(!root.all().some(n => n.type === "checkbox" && n.checked));
});

test("reading checklist distinguishes saved choices, offline reader checks and guest access", () => {
  for (const guest of ["selected", "outside", "review"]) {
    for (const archive of [true, false]) {
      const data = installedSnapshot();
      data.areas = [];
      data.mapsIncluded = false;
      data.resources = [data.resources[0]];
      const row = data.resources[0];
      row.guest = guest;
      if (!archive) Object.assign(row, { provider: "local", goal: "files" });
      const {root} = start(JSON.stringify(data));
      const find = t => root.all().find(n => n.textContent === t);
      find("Continue to Areas").onclick();
      find("Continue to Resources").onclick();
      const input = root.all().find(n => n.type === "checkbox");
      input.checked = true;
      input.onchange();
      find("Continue to Review").onclick();
      const text = root.all().map(n => n.textContent).join(" ");
      assert.match(text, /Reader compatibility unverified/);
      assert.equal(text.includes(archive ? "From guest Books" : "From the guest page"), guest === "selected");
      assert.equal(text.includes("check sharing and the Kiwix reader"), archive && guest === "selected");
      assert.equal(text.includes("Check your saved choice first"), guest === "review");
      assert.equal(text.includes("Test your own copy privately"), guest === "outside");
      assert.equal(find("Review guest choices").href, "/share");
      assert.equal(find("Check reading files").href, "/library");
      assert.equal(find("Check Kiwix archives")?.href, archive ? "/library/prepare?source=kiwix" : undefined);
      find("Back").onclick();
      const again = root.all().find(n => n.type === "checkbox");
      again.checked = false;
      again.onchange();
      find("Continue to Review").onclick();
      assert.ok(find("Nothing selected."));
      assert.ok(!find("Check reading files") && !find("Check Kiwix archives"));
    }
  }
});
