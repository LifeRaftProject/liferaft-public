// Read-only projection of one owner snapshot. A draft cannot authorize any operation.
(() => {
"use strict";
const providers = {
  kiwix: "Kiwix · ZIM", file: "Selected PDF or TXT", pmtiles: "PMTiles",
  kolibri: "Kolibri · metadata only", local: "Local file", builtin: "Built in",
};
const goals = { maps: "Explore local maps", learn: "Study offline", files: "Keep useful files" };
const costs = ["local", "network", "work", "retention"];
const steps = ["Needs", "Areas", "Resources", "Review"];
const check = ok => { if (!ok) throw Error("Invalid planning snapshot"); };
const text = (s, max) => typeof s === "string" && s.trim() && [...s].length <= max &&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s);
const amount = n => n === null || (Number.isSafeInteger(n) && n >= 0);
function shape(o, keys) {
  check(o && typeof o === "object" && !Array.isArray(o) &&
    keys.length === Object.keys(o).length && keys.every(k => Object.hasOwn(o, k)));
}
function parse(raw) {
  check(typeof raw === "string" && raw.length <= 131072);
  const s = JSON.parse(raw);
  const live = s?.version === 2;
  shape(s, ["version", "storage", "resources", "areas", ...(live ? ["mapsIncluded"] : [])]);
  check((s.version === 1 || live) && Array.isArray(s.resources) && s.resources.length <= 96 &&
    Array.isArray(s.areas) && s.areas.length <= 24);
  if (live) check(typeof s.mapsIncluded === "boolean" && (s.mapsIncluded || !s.areas.length));
  const keys = ["capacity", "free", "reserve", "other"];
  shape(s.storage, keys);
  const { capacity, free } = s.storage;
  check(keys.every(k => amount(s.storage[k])) && (capacity === null ||
    (capacity > 0 && (free === null || free <= capacity))));
  const index = new Map();
  for (const r of s.resources) {
    shape(r, ["id", "title", "provider", "goal", ...costs, ...(live ? ["installed", "guest", "indexNote"] : [])]);
    check(typeof r.id === "string" && /^[a-z0-9_-]{1,64}$/.test(r.id) && !index.has(r.id) &&
      text(r.title, 120) && typeof r.provider === "string" && Object.hasOwn(providers, r.provider) &&
      typeof r.goal === "string" && Object.hasOwn(goals, r.goal) &&
      (r.goal === "maps") === (r.provider === "pmtiles") && costs.every(k => amount(r[k])));
    if (r.provider === "kolibri") check(costs.every(k => r[k] === null));
    if (live) {
      check(Number.isSafeInteger(r.installed) && r.installed > 0 && r.local === 0 && r.network === 0 &&
        r.work === null && r.retention === null && ["selected", "outside", "review"].includes(r.guest));
      if (r.provider === "pmtiles") check(s.mapsIncluded && r.installed <= 512 * 1024 * 1024 && text(r.indexNote, 140));
      else check(r.indexNote === null && ((r.provider === "kiwix" && r.goal === "learn") ||
        (r.provider === "local" && r.goal === "files")));
    }
    index.set(r.id, r);
  }
  for (const area of s.areas) {
    shape(area, ["name", "radius", "unit", "resource"]);
    check(text(area.name, 80) && Number.isInteger(area.radius) && area.radius >= 1 &&
      area.radius <= 250 && ["mi", "km"].includes(area.unit) &&
      (area.resource === null || index.get(area.resource)?.provider === "pmtiles"));
  }
  return s;
}

function fresh() { return { step: 0, goals: [], areas: [], picks: [], notices: [] }; }
function selection(s, d) {
  const areas = s.areas.filter((_, i) => d.areas.includes(i));
  const ids = new Set([...d.picks, ...areas.map(a => a.resource)]);
  return { areas, rows: s.resources.filter(r => ids.has(r.id)) };
}
const eligible = r => ["file", "kiwix", "pmtiles"].includes(r.provider);
function change(s, d, field, value, on) {
  if (field === "step") {
    check(Number.isInteger(value) && value >= 0 && value < steps.length);
    return { ...d, step: value };
  }
  check(typeof on === "boolean");
  const valid = field === "goals" ? Object.keys(goals) :
    field === "areas" ? s.areas.map((_, i) => i) :
    field === "picks" ? s.resources.filter(r => r.goal !== "maps").map(r => r.id) :
    field === "notices" ? selection(s, d).rows.filter(eligible).map(r => r.id) : [];
  check(valid.includes(value));
  const next = { ...d, [field]: on ? [...new Set([...d[field], value])] : d[field].filter(v => v !== value) };
  const { rows } = selection(s, next);
  next.notices = next.notices.filter(id => rows.some(r => r.id === id && eligible(r)));
  return next;
}
function budget(s, d) {
  const { areas, rows } = selection(s, d);
  const { capacity, free, reserve, other } = s.storage;
  const missing = areas.filter(a => a.resource === null).length;
  const sum = values => values.reduce((n, v) => n + BigInt(v ?? 0), 0n);
  const known = Object.fromEntries(costs.map(k => [k, sum(rows.map(r => r[k]))]));
  const unknown = missing + rows.filter(r => costs.some(k => r[k] === null)).length;
  const need = known.local + known.work + known.retention + sum([reserve, other]);
  const left = free === null ? null : BigInt(free) - need;
  const complete = !unknown && ![capacity, free, reserve, other].includes(null);
  const installed = sum(rows.map(r => r.installed));
  const display = k => missing || rows.some(r => r[k] === null) ? null : known[k];
  return { ...known, need, left, unknown, complete, installed, display };
}
const bytes = n => n === null ? "Unknown" : BigInt(n).toLocaleString("en") + " B";
function compact(n) {
  if (n < 1000000n) return bytes(n);
  const unit = n >= 1000000000n ? 1000000000n : 1000000n;
  return (n / unit) + "." + ((n * 10n / unit) % 10n) + (unit === 1000000n ? " MB" : " GB");
}
function mount(root, s) {
  const el = (tag, label, cls) => {
    const n = document.createElement(tag);
    if (label != null) n.textContent = label;
    if (cls) n.className = cls;
    return n;
  };
  let d = fresh();
  const summary = el("section", null, "card kit-budget"), total = el("strong");
  total.setAttribute("role", "status");
  const bar = el("progress"), details = el("details"), numbers = el("div", null, "fine");
  bar.setAttribute("aria-label", "Known used and planned space including reserves");
  details.append(el("summary", "Space and transfer details"), numbers);
  summary.append(total, bar, details);
  const page = el("div");
  root.replaceChildren(summary, page);
  function refresh() {
    const b = budget(s, d), { capacity, free, reserve, other } = s.storage;
    const low = b.left !== null && b.left < 0n;
    total.textContent = low ? "Short by at least " + compact(-b.left) :
      b.complete ? compact(b.left) + " left after plan" : "Estimate incomplete · " + compact(b.need) + " known need";
    bar.hidden = capacity === null || free === null;
    if (!bar.hidden) {
      bar.max = capacity;
      bar.value = Math.min(capacity, capacity - free + Number(b.need));
    }
    numbers.replaceChildren();
    if (s.version === 2) numbers.append(el("p", "Selected files already on Hub · " + bytes(b.installed)),
      el("p", "Each file entry counts once. Physical disk use may differ."));
    for (const [label, n] of [["Capacity", capacity], ["Free now", free], ["System reserve", reserve],
      ["Other reservations", other], ["New files", b.display("local")], ["Working space", b.display("work")],
      ["Extra space for the previous copy", b.display("retention")], ["Network transfer", b.display("network")], ["Known space needed", b.need],
      [b.complete ? "Remaining after plan" : "Remaining after known costs", b.left]])
      numbers.append(el("p", label + " · " + bytes(n)));
    numbers.append(el("p", b.unknown ? b.unknown + " incomplete items. Totals include known amounts only." :
      "Network transfer is separate. Shared resources count once."));
  }
  const guest = { selected: "Selected in Share", outside: "Outside guest selection", review: "Awaiting review in Share" };
  const link = (box, title, href) => {
    const a = el("a", title);
    a.href = href;
    box.append(a);
  };
  function comparison(box, files) {
    const panel = el("dialog");
    const title = "Compare resource sources";
    const content = el("div");
    content.append(el("p", "Compare each edition separately. Check its terms and the reader before copying."));
    for (const r of files) {
      const row = el("section", null, "kit-source");
      row.append(el("bdi", r.title), el("p", providers[r.provider]));
      if (s.version === 2) row.append(el("p", "On Hub · " + bytes(r.installed), "fine"));
      row.append(
        el("p", "New space · " + bytes(r.local) + " · Network · " + bytes(r.network), "fine"),
        el("p", r.provider === "kiwix" ? "Check the archive date and open a page in the offline reader." :
          r.provider === "kolibri" ? "Channel listing only. Lessons require a separate compatible service." :
          r.provider === "file" ? "Check the exact edition and checksum. Open it offline." :
          r.provider === "builtin" ? "Check this guide on the Hub while offline." :
          "Check the original source, permissions and playback on the intended device.", "fine"));
      content.append(row);
    }
    if (typeof panel.showModal !== "function") {
      const inline = el("details");
      inline.append(el("summary", title), content);
      box.append(inline);
      return;
    }
    const opener = el("button", title, "quiet"), close = el("button", "Close comparison");
    opener.type = close.type = "button";
    opener.setAttribute("aria-haspopup", "dialog");
    const label = el("h3", title);
    label.id = "kit-compare-title";
    panel.setAttribute("aria-labelledby", label.id);
    panel.append(label, close, content);
    opener.onclick = () => { panel.showModal(); panel.scrollTop = 0; close.focus(); };
    close.onclick = () => panel.close();
    panel.onclose = () => { if (opener.isConnected) opener.focus(); };
    box.append(opener, panel);
  }
  function draw(focus) {
    const heading = el("h2", (d.step + 1) + " of 4 · " + steps[d.step]);
    heading.tabIndex = -1;
    page.replaceChildren(heading);
    const group = (title, note) => {
      const box = el("section", null, "card");
      box.append(el("h3", title), el("p", note, "fine"));
      page.append(box);
      return box;
    };
    const button = (title, step) => {
      const b = el("button", title, step <= d.step ? "quiet" : "");
      b.type = "button";
      b.onclick = () => { d = change(s, d, "step", step); draw(true); };
      return b;
    };
    const choice = (box, field, value, title) => {
      const label = el("label", null, "kit-choice"), input = el("input");
      input.type = "checkbox";
      input.autocomplete = "off";
      input.checked = d[field].includes(value);
      input.onchange = () => { d = change(s, d, field, value, input.checked); refresh(); };
      label.append(input, el("bdi", title));
      box.append(label);
    };
    const { areas, rows } = selection(s, d);
    if (d.step === 0) {
      const box = group("What would help?", "Choose any. Suggestions never select files for you.");
      for (const [id, label] of Object.entries(goals)) choice(box, "goals", id, label);
    } else if (d.step === 1) {
      const box = group(d.goals.includes("maps") ? "Suggested · Saved map areas" : "Saved map areas", s.areas.length ?
        "Select areas for this draft. Check coverage offline, including the edges." :
        s.mapsIncluded === false ? "Area checks skipped. Restart planning to include saved areas." :
        "No saved areas. You can continue without maps.");
      if (s.mapsIncluded === false) link(box, "Restart planning", "/library/kit");
      s.areas.forEach((a, i) => {
        const map = s.resources.find(r => r.id === a.resource);
        choice(box, "areas", i, a.name + " · " + a.radius + " " + a.unit +
          (map ? " · " + map.title : " · No map linked"));
        if (map?.indexNote) box.append(el("p", compact(BigInt(map.installed)) + " on Hub · " + map.indexNote, "fine"));
      });
    } else if (d.step === 2) {
      const files = s.resources.filter(r => r.goal !== "maps");
      const box = group("Choose editions", files.length ? "Check copying rights and the exact edition before preparation." :
        "No library choices supplied for this Hub.");
      if (files.length > 1) comparison(box, files);
      for (const r of files) {
        choice(box, "picks", r.id, (d.goals.includes(r.goal) ? "Suggested · " : "") + r.title);
        box.append(el("p", providers[r.provider] + (s.version === 2 ?
          " · On Hub " + compact(BigInt(r.installed)) : " · New space " + bytes(r.local)), "fine"));
      }
    } else {
      const box = group("Private checklist", "Keep the last working copy until its replacement is verified, indexed and tested offline. Recheck rights if terms change.");
      if (!rows.length && !areas.length) box.append(el("p", "Nothing selected."));
      for (const a of areas) {
        const map = rows.find(r => r.id === a.resource);
        box.append(el("p", a.name + " · " + a.radius + " " + a.unit + " · " + (map ? map.title : "No map linked")));
      }
      if (areas.length) link(box, areas.some(a => a.resource === null) ? "Prepare a regional map" :
        "Review map files and indexes", "/library/prepare?source=maps");
      if (s.version === 2 && rows.length) box.append(el("p",
        "Share choices are a snapshot. Test access from a guest device after sharing.", "fine"));
      for (const r of rows) {
        box.append(el("bdi", r.title + " · " + providers[r.provider]));
        if (s.version === 2) {
          box.append(el("p", "On Hub · " + bytes(r.installed), "fine"), el("p", guest[r.guest], "fine"));
          if (r.provider === "pmtiles") {
            box.append(el("p", "SHA-256 matches the saved link. The listed bounds include the selected centers.", "fine"),
              el("p", r.indexNote, "fine"), el("p", "Coverage unverified. Check edges and zoom levels offline.", "fine"));
          } else {
            const test = r.guest === "outside" ? "Test your own copy privately in a compatible offline reader." :
              r.guest === "review" ? "Check your saved choice first. Review the edition in Share." :
              r.provider === "kiwix" ? "From guest Books, open an article offline. If the link is missing, check sharing and the Kiwix reader." :
              "From the guest page, open the file offline on the intended device.";
            box.append(el("p", "File length matches the catalog. Contents and search unverified.", "fine"),
              el("p", "Reader compatibility unverified. " + test, "fine"));
          }
        } else box.append(el("p", r.provider === "kolibri" ? "Blocked until a compatible package exists." :
          "Offline use unverified · Network " + bytes(r.network) + " · New space " + bytes(r.local), "fine"));
      }
      if (s.version === 2 && rows.some(r => r.provider === "local" || r.provider === "kiwix")) {
        box.append(el("p", "Leaving clears this draft. Note your choices before opening another page.", "fine"));
        const checks = el("div", null, "buttons");
        link(checks, "Check reading files", "/library");
        if (rows.some(r => r.provider === "kiwix")) link(checks, "Check Kiwix archives", "/library/prepare?source=kiwix");
        box.append(checks);
      }
      const prefs = rows.filter(eligible);
      if (prefs.length) {
        const updates = group("Future update notices", "Draft only. No checks run. Each source needs separate permission before going online.");
        for (const r of prefs) choice(updates, "notices", r.id, r.title + " · " + providers[r.provider]);
      }
      page.append(el("p", "No space reserved. Review the source and approve each transfer separately. Guest sharing remains a separate decision."));
      if (rows.length) link(page, "Review guest choices", "/share");
    }
    const nav = el("div", null, "buttons");
    if (d.step) nav.append(button("Back", d.step - 1));
    if (d.step < 3) nav.append(button("Continue to " + steps[d.step + 1], d.step + 1));
    else nav.append(button("Edit areas", 1), button("Edit needs", 0));
    page.append(nav);
    refresh();
    if (focus) heading.focus();
  }
  draw(false);
}
if (typeof module !== "undefined" && module.exports) module.exports = { parse, fresh, change, selection, budget, mount };
else {
  const root = document.getElementById("kit"), data = document.getElementById("kit-data");
  try { mount(root, parse(data.textContent)); }
  catch { root.textContent = "Resource information unavailable. Reopen planning to try again."; }
  finally { data?.remove(); }
  addEventListener("pagehide", () => root.replaceChildren());
  addEventListener("pageshow", e => { if (e.persisted) root.textContent = "Draft cleared. Reopen planning to start again."; });
}
})();
