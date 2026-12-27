// The Incident Desk. The notebook is sealed and opened here, in the owner's
// browser. The hub only gets bytes that it can't read:
// "LRF1", 16 bytes of salt, 12 bytes for this one save, and AES-GCM.
(() => {
"use strict";
const $ = (id) => document.getElementById(id);
const root = $("incident"), panel = $("panel"), url = "/incident/notebook";
const serverHost = root?.hasAttribute('data-server');
const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const MOST = 3 * 1024 * 1024, FILE = 1024 * 1024, EVENTS = 250;

// ---- What the notebook knows ----

const KINDS = {
  power: ["Power is out", "power"], water: ["Water trouble", "water"], storm: ["Storm", ""],
  cell: ["No phone or internet", "radio"], leave: ["We have to leave", ""], other: ["Something else", ""],
};
// First things to do. Whatever is about safety links to the guide that says it.
const HEADCOUNT = ["count", "Account for everyone, pets too", { tab: "people" }];
const AGREE = ["agree", "Agree when and how everybody checks in next", { tab: "people" }];
const FIRST = {
  power: [HEADCOUNT, ["report", "Report the outage, even if a neighbor may have", { guide: "power" }],
    ["generator", "Generator: only outside, away from the house, never wired into it", { guide: "power" }],
    ["fridge", "Keep the refrigerator and freezer closed", { guide: "power" }],
    ["unplug", "Unplug equipment until the power is back and steady", { guide: "power" }],
    ["battery", "Write down the battery's charge and what it runs", { tab: "power" }], AGREE],
  water: [HEADCOUNT, ["advisory", "Find out which advisory it is: boil, do not drink, or do not use", { guide: "water" }],
    ["bottled", "Use only bottled water until you know", { guide: "water" }],
    ["stock", "Count the water that you have", { tab: "supplies" }], AGREE],
  storm: [HEADCOUNT, ["warnings", "Listen to a weather radio, or any radio, for warnings", { guide: "radio" }],
    ["charge", "Charge phones, radios and lamps now", null],
    ["battery", "Write down the battery's charge and what it runs", { tab: "power" }],
    ["stock", "Count water, food and medicine", { tab: "supplies" }], AGREE],
  cell: [HEADCOUNT, ["radio", "Turn on a radio for news and warnings", { guide: "radio" }],
    ["mesh", "Send a test message by radio", { href: "/messages" }],
    ["group", "Ask your group over LoRa whether everybody is OK", { href: "/messages/group" }],
    ["meet", "Agree on a place to meet if nobody can call", { tab: "places" }],
    ["neighbors", serverHost ? "Share the guest page with neighbors on this network" : "Offer the neighbors the guest Wi-Fi", { href: "/" }], AGREE],
  leave: [HEADCOUNT, ["where", "Decide where to go, and save the place", { tab: "places" }],
    ["take", "Pack medicine, papers, keys, chargers and water", null],
    ["pets", "Pack for the pets: carrier, leash and food", null],
    ["hub", serverHost ? "Take an offline copy of the guides and a radio" : "Take the hub, its power supply and a radio", null],
    ["tell", "Tell somebody outside where you are going", null], AGREE],
  other: [HEADCOUNT, ["news", "Check official warnings and news", { guide: "radio" }],
    ["stock", "Count water, food and medicine", { tab: "supplies" }],
    ["battery", "Write down the battery's charge and what it runs", { tab: "power" }], AGREE],
};
// What only a person can check. It counts for a day.
const HANDS = [
  ["guide", "Open a guide on a phone, with the internet off"], ["map", "Look at your street on the map, with the internet off"],
  ["guest", serverHost ? "Open the guest page from a second device and check that the dashboard stays private" : "Join the guest Wi-Fi, and see that the dashboard stays closed"], ["radio", "Send a radio message, and get an answer"],
  ["vault", "Open the password vault"], ["backup", serverHost ? "Save a backup and check the recovery copy on separate storage" : "Save a backup, and find the spare card"], ["battery", serverHost ? "Check backup power for the server and router" : "Run the hub from its battery for an hour"],
];
const STATUS = ["Safe", "On the way", "Needs help", "No contact"];
// In the units that the owner chose. Four liters are a little more than a gallon.
const METRIC = "metric" in root.dataset, AMOUNT = METRIC ? "liters" : "gallons", A_DAY = METRIC ? 4 : 1;
const OFFERS = [
  ["water", "Drinking water", AMOUNT, A_DAY], ["meals", "Food", "meals", 1], ["medicine", "Medicine", "doses", 1],
  ["pets", "Pet food", "portions", 1], ["wash", "Water for washing", AMOUNT, A_DAY], ["fuel", "Fuel", AMOUNT, METRIC ? 5 : 1],
];
const PLURAL = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const blank = () => ({ schema: 1, now: null, past: [], tasks: {}, checks: {}, lists: {}, people: [], stock: [], power: {}, places: [], events: [], file: null, minutes: 5 });
const iso = () => new Date().toISOString();
const id = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const short = (n) => String(Math.round(n * 100) / 100);
const when = (t) => {
  const d = new Date(t), today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString([], today ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};
const span = (ms) => {
  const m = Math.max(0, Math.floor(ms / MINUTE)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${PLURAL(d, "day")}, ${h % 24} h` : h ? `${h} h ${m % 60} min` : `${m} min`;
};
const late = (p) => !!p.next && Date.parse(p.next) < Date.now();
const fresh = (at) => { const age = Date.now() - Date.parse(at); return age >= -5 * MINUTE && age < DAY; };

// What is left of something by now. It counts down only while something is
// going on, from the last count or from the start, whichever came later.
function left(item) {
  const have = num(item.have), use = num(item.use);
  if (have === null) return { have, days: null };
  if (!use) return { have, days: null, unknown: true };
  const from = state.now ? Math.max(Date.parse(item.at), Date.parse(state.now.began)) : Date.now();
  const days = Math.max(0, have / use - Math.max(0, Date.now() - from) / DAY);
  return { have, use, days, guess: days * use, tone: days < 1 ? "crit" : days < 3 ? "warn" : "" };
}

// The battery from its last reading on, in steps of a quarter of an hour. The
// sun's part follows a half wave from sunrise to sunset.
function forecast(p, { less = false, cloudy = false } = {}) {
  const size = num(p.size), charge = num(p.charge), watts = num(p.watts);
  if (!size || charge === null || !watts || !p.at) return null;
  const load = watts * (less ? 0.6 : 1), solar = cloudy ? 0 : num(p.solar) || 0;
  const rise = root.dataset.rise ? Number(root.dataset.rise) : 420, set = root.dataset.set ? Number(root.dataset.set) : 1080;
  const start = Date.parse(p.at), end = Math.max(start, Date.now()) + 30 * HOUR, points = [];
  let wh = (size * Math.min(100, charge)) / 100, empty = null, now = null;
  for (let t = start; t <= end && points.length < 3000; t += 15 * MINUTE) {
    if (now === null && t + 15 * MINUTE > Date.now()) now = points.length;
    points.push({ t, wh });
    const d = new Date(t), minute = d.getHours() * 60 + d.getMinutes() + 7.5, through = (minute - rise) / (set - rise);
    const sun = through > 0 && through < 1 ? ((solar * Math.PI) / 2 / ((set - rise) / 60)) * Math.sin(Math.PI * through) : 0;
    wh = Math.min(size, Math.max(0, wh + (sun - load) / 4));
    if (wh === 0 && empty === null) empty = t + 15 * MINUTE;
  }
  if (now === null) return { old: true, size, load, solar };
  const ahead = points.slice(now), low = ahead.reduce((a, b) => (b.wh < a.wh ? b : a));
  return { size, load, solar, points: ahead, now: ahead[0].wh, empty, low, rise, set, age: Date.now() - start };
}

// ---- Checklists ----

// The lists that the hub brings along. What the household adds to one of them
// is in state.lists under the same id: when it began, what is done, who does
// what, notes, reminders, more steps, and steps that were left out. A list of
// the household's own has its name there too.
const LISTS = JSON.parse($("lists").textContent);
const PARTS = LISTS[0].parts.map((p) => [p.code, p.name]);
const mine = (s, key) => (s.lists[key] ??= { since: "", steps: {}, more: [], off: [] });
function listOf(key, s = state) {
  const base = LISTS.find((l) => l.id === key), o = s.lists[key] || { since: "", steps: {}, more: [], off: [] };
  if (!base && !o.name) return null;
  const all = [...(base ? base.parts.flatMap((p) => p.steps.map((x) => ({ ...x, part: p.code }))) : []), ...o.more.map((x) => ({ ...x, own: true }))];
  const steps = all.filter((x) => !o.off.includes(x.id)).map((x) => ({ ...x, ...o.steps[x.id] }));
  return { key, title: base ? base.title : o.name, lead: base ? base.lead : "Written by your household.", kind: base ? base.kind : "own", incident: base?.incident, since: o.since, steps, out: all.filter((x) => o.off.includes(x.id)), done: steps.filter((x) => x.done).length };
}
const allLists = (s = state) => [...new Set([...LISTS.map((l) => l.id), ...Object.keys(s.lists)])].map((key) => listOf(key, s)).filter(Boolean);
// The clock of a list runs from the start of what is going on, if it is for that.
const start = (s, key) => { const o = mine(s, key); o.since ||= s.now && LISTS.find((l) => l.id === key)?.incident === s.now.kind ? s.now.began : iso(); return o; };
// Ready for the next time. Who does what, notes and more steps stay.
const clear = (s, key) => { const o = mine(s, key); o.since = ""; for (const x of Object.values(o.steps)) { delete x.done; delete x.remind; } };
const due = (l, x) => (x.remind ? Date.parse(x.remind) : l.since && (x.by || x.at) ? Date.parse(l.since) + (x.by || x.at) * MINUTE : null);
const overdue = (l, x) => { const t = x.done ? null : due(l, x); return t !== null && t <= Date.now(); };
const brief = (text, most = 90) => (text.length > most ? text.slice(0, most - 1).trimEnd() + "…" : text);
const quote = (text) => `"${brief(text)}"`;

// ---- Sealing ----

const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });
let state = null, key = null, salt = null, sealed = null, version = "", brought = null, starting = false;
let tab = "now", list = "", full = false, dirty = false, busy = false, turn = 0, closesAt = 0, stopDevice = () => {}, less = false, cloudy = false;

const say = (text = "", bad = false) => { $("said").textContent = text; $("said").className = text ? (bad ? "flash bad" : "flash") : ""; };
async function run(fn) {
  try { await fn(); } catch (e) { say(e instanceof Error && e.message ? e.message : "That didn't work.", true); }
}
async function derive(pass, salt) {
  const base = await crypto.subtle.importKey("raw", encoder.encode(pass.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const magic = (bytes) => bytes.length > 48 && bytes[0] === 76 && bytes[1] === 82 && bytes[2] === 70 && bytes[3] === 49;
async function unseal(secret, bytes) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(20, 32) }, secret, bytes.slice(32));
  const s = JSON.parse(decoder.decode(plain));
  if (s?.schema !== 1) throw Error("This notebook comes from a newer Life Raft.");
  return { ...blank(), ...s };
}
async function seal(secret, salt, s) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, secret, encoder.encode(JSON.stringify(s))));
  const bytes = new Uint8Array(32 + body.length);
  bytes.set(encoder.encode("LRF1")); bytes.set(salt, 4); bytes.set(iv, 20); bytes.set(body, 32);
  if (bytes.length > MOST) throw Error("The notebook is full. Take the shared file out first.");
  return bytes;
}
const SILENT = "The hub didn't answer, or you were signed out. Nothing was changed. Load the page again.";
async function fetchSealed(have = "") {
  // Looking for news by itself is no sign that somebody is here.
  const r = await fetch(url, { cache: "no-store", redirect: "error", headers: have ? { "x-have": have, "x-quiet": "1" } : {} }).catch(() => { throw Error(SILENT); });
  if (r.status === 204) return null;
  if (r.status === 404) return { bytes: null, version: "" };
  if (r.status === 503) throw Error("The memory card didn't answer. Restart the hub, then look again.");
  if (!r.ok) throw Error(SILENT);
  return { bytes: new Uint8Array(await r.arrayBuffer()), version: r.headers.get("x-version") };
}
/// Gives the new version, or null when somebody else was faster.
async function send(bytes, basedOn) {
  const r = await fetch(url, { method: "POST", redirect: "error", body: bytes, headers: { "x-key": root.dataset.key, "x-based-on": basedOn, "content-type": "application/octet-stream" } })
    .catch(() => { throw Error("Not saved. " + SILENT); });
  if (r.ok) return r.headers.get("x-version");
  if (r.status === 409) return null;
  throw Error(r.status === 403 ? "Not saved. This page is too old. Load it again." : r.status === 507 ? "Not saved. The memory card is full or can't be written." : "Not saved. The hub refused it.");
}

// Every change is a function, so that it can be made again on top of what
// another phone has saved in the meantime.
async function commit(change, event, { quiet = false } = {}) {
  if (busy || !state) return;
  busy = true; const mine = turn; focusKeep(); panel.inert = $("banner").inert = true;
  try {
    for (let tries = 0; tries < 5; tries++) {
      const next = structuredClone(state); change(next);
      if (event) log(next, event);
      const bytes = await seal(key, salt, next), saved = await send(bytes, version);
      if (mine !== turn) return;
      if (saved) {
        state = next; sealed = bytes; version = saved; dirty = false; if (!quiet) say();
        $("saved").textContent = "Saved " + when(iso()); return;
      }
      const theirs = await fetchSealed();
      if (mine !== turn) return;
      if (!(await adopt(theirs))) return;
    }
    throw Error("Not saved. Another phone keeps saving. Try again.");
  } finally { busy = false; panel.inert = $("banner").inert = false; if (state && mine === turn) render(); }
}
// Takes over what another phone has saved. False when this one can't open it.
async function adopt(theirs) {
  const mine = turn;
  try {
    const s = await unseal(key, theirs.bytes);
    if (mine !== turn) return false;
    state = s; sealed = theirs.bytes; version = theirs.version; return true;
  } catch {
    if (mine === turn) { lock(); say("The passphrase was changed, or another notebook was put here, by another phone. Open it again.", true); }
    return false;
  }
}
const log = (s, event) => {
  const e = typeof event === "string" ? { text: event } : event, last = s.events[0];
  // Tapping "minus" ten times is one line, not ten.
  if (e.same && last?.same === e.same && Date.now() - Date.parse(last.at) < 10 * MINUTE) s.events.shift();
  s.events.unshift({ id: id(), at: iso(), ...e }); s.events = s.events.slice(0, EVENTS);
};

// ---- Opening and locking ----

async function look() {
  const got = await fetchSealed();
  sealed = got.bytes; version = got.version; brought = null; starting = false; ask();
}
function ask() {
  const fresh = !sealed || starting, making = fresh && !brought;
  $("closed").hidden = false;
  $("ask").textContent = brought ? "Open the copy" : making ? "Start your household's notebook" : "Open the notebook";
  $("about").textContent = brought ? "Type the passphrase that this copy was saved with. Then it becomes the notebook on this hub."
    : making ? "One notebook for the household: who is where, what is left, and what happened. This browser seals it before it goes to the hub, so the hub can't read it."
    : "Type its passphrase. It opens in this browser only.";
  $("twice").hidden = $("advice").hidden = !making;
  $("unlock").elements.repeat.required = making; $("unlock").elements.secret.minLength = making ? 12 : 0;
  $("open").textContent = brought ? "Bring it back" : making ? "Start" : "Open";
  $("forgot").hidden = !sealed || starting;
}
$("show").onchange = () => { for (const n of ["secret", "repeat"]) $("unlock").elements[n].type = $("show").checked ? "text" : "password"; };
$("bring").onchange = () => run(async () => {
  const f = $("bring").files[0]; if (!f) return;
  const bytes = f.size <= MOST ? new Uint8Array(await f.arrayBuffer()) : new Uint8Array();
  if (!magic(bytes)) { $("bring").value = ""; throw Error("That isn't a notebook of a Life Raft."); }
  brought = bytes; say(); ask(); $("unlock").elements.secret.focus();
});
$("fresh").onclick = () => {
  if (!confirm("Put a new, empty notebook in the place of the old one? A copy of the old one is saved on this phone or computer first.")) return;
  download(copyName("old"), sealed); starting = true; ask(); $("unlock").elements.secret.focus();
};
$("unlock").onsubmit = (e) => {
  e.preventDefault(); const f = e.currentTarget.elements;
  run(async () => {
    if (busy) return; busy = true; $("open").disabled = true; const text = $("open").textContent; $("open").textContent = "One moment…"; say();
    try {
      const pass = f.secret.value, mine = turn, from = brought || (starting ? null : sealed);
      if (!from && pass.trim().length < 12) throw Error("Take at least 12 letters.");
      if (!from && pass !== f.repeat.value) throw Error("The two passphrases aren't the same.");
      const s = from ? from.slice(4, 20) : crypto.getRandomValues(new Uint8Array(16));
      const secret = await derive(pass, s);
      let opened;
      if (from) {
        try { opened = await unseal(secret, from); }
        catch (e) { throw e.name === "OperationError" ? Error("That passphrase doesn't open it.") : e; }
      } else { opened = blank(); log(opened, "Notebook started"); }
      if (brought || !from) {
        if (brought && sealed && !confirm("Put this copy in the place of the notebook that is on the hub now?")) return;
        const bytes = await seal(secret, s, opened), saved = await send(bytes, version);
        if (!saved) { await look(); throw Error("Another phone was faster. Its notebook is here now. Open it with its passphrase."); }
        sealed = bytes; version = saved;
      }
      if (mine !== turn) return;
      state = opened; key = secret; salt = s; brought = null; starting = false;
      e.target.reset(); $("show").onchange(); $("bring").value = ""; $("closed").hidden = true; $("desk").hidden = false; [tab, list] = wanted(); history.replaceState(null, "", location.pathname);
      touch(); render(); $("banner").querySelector("h2")?.focus({ preventScroll: true });
      askRoll().then(() => { if (state && atRest()) { focusKeep(); render(); } });
    } finally { busy = false; $("open").disabled = false; if ($("open").textContent === "One moment…") $("open").textContent = text; }
  });
};
function lock() {
  turn++; stopDevice(); stopDevice = () => {}; state = key = salt = null; closesAt = 0; dirty = less = cloudy = full = false; list = "";
  for (const n of ["panel", "banner", "tabs"]) $(n).replaceChildren(); delete root.dataset.active; opened.clear();
  sheet(); $("desk").hidden = true; $("soon").hidden = true; $("saved").textContent = ""; $("unlock").reset(); $("show").onchange(); say();
  run(look);
}
$("lock").onclick = () => { if (keepTyping()) lock(); };
const touch = () => {
  if (!state) return;
  if (closesAt && Date.now() > closesAt) return lock();
  closesAt = Date.now() + state.minutes * MINUTE; $("soon").hidden = true;
};
$("stay").onclick = touch;
for (const what of ["keydown", "pointerdown", "input"]) document.addEventListener(what, touch, true);
addEventListener("pagehide", () => { turn++; stopDevice(); state = key = salt = null; panel.replaceChildren(); $("banner").replaceChildren(); sheet(); $("desk").hidden = true; });
addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
addEventListener("beforeunload", (e) => { if (dirty || (busy && state)) e.preventDefault(); });
const keepTyping = () => !dirty || confirm("Leave what you typed, without saving it?");
panel.addEventListener("input", (e) => { if (!e.target.matches("[data-free]")) dirty = true; });

setInterval(() => {
  if (!state) return;
  const seconds = Math.ceil((closesAt - Date.now()) / 1000);
  if (seconds <= 0) return lock();
  $("soon").hidden = seconds > 45;
  if (seconds <= 45) $("left").textContent = `Nobody touched this page for a while. The notebook locks in ${seconds} s.`;
}, 1000);
// Whether the page can be drawn again without taking something out of somebody's hands.
const atRest = () => !dirty && !panel.contains(document.activeElement?.closest("input, select, textarea, audio")) && !document.querySelector(":active:is(button, a, summary, label)") && tab !== "more";

// Another page can ask for a part of the notebook, such as #lists/pets.
function wanted() {
  const [to, which = ""] = location.hash.slice(1).split("/");
  return Object.hasOwn(PAGES, to) ? [to, to === "lists" ? which : ""] : ["now", ""];
}
addEventListener("hashchange", () => { if (state && location.hash) go(...wanted()); });

// A reminder rings once, and only while the notebook is open somewhere.
const rung = new Set();
let sound = null;
const reminders = () => allLists().flatMap((l) => l.steps.filter((x) => x.remind && !x.done).map((x) => [l.key + x.id + x.remind, Date.parse(x.remind)]));
// Browsers let a page make noise only after a tap.
function wakeSound() { try { sound ??= new AudioContext(); if (sound.state === "suspended") sound.resume(); } catch { /* No sound here. */ } }
document.addEventListener("click", () => { if (state && reminders().length) wakeSound(); });
function remind() {
  const fresh = reminders().filter(([k, t]) => t <= Date.now() && Date.now() - t < 10 * MINUTE && !rung.has(k));
  if (!fresh.length) return;
  if (atRest()) { focusKeep(); render(); }
  if (sound?.state !== "running") return;
  for (const [k] of fresh) rung.add(k);
  try {
    for (const [i, tone] of [880, 660, 880].entries()) {
      const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime + i * 0.35;
      o.frequency.value = tone; g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g).connect(sound.destination); o.start(t); o.stop(t + 0.3);
    }
  } catch { /* It still stands on the page. */ }
}
setInterval(() => { if (state) remind(); }, 5000);

// What people answered over LoRa. It comes from the hub, and is put beside the
// notebook only here. The hub never hears which of them are in the notebook.
const STANDS = { trouble: ["Needs help", "bad"], way: ["On the way", "good"], well: ["OK", "good"], unclear: ["Wrote something else", "look"], silent: ["No answer yet", ""], unreached: ["Not reached yet", "look"], unasked: ["Not asked yet", ""] };
const MEANS = { trouble: "Needs help", way: "On the way", well: "Safe" }, OLD = 6 * HOUR;
let roll = { state: "", people: [] };
async function askRoll() {
  let next = { state: "away", people: [] };
  try {
    const r = await fetch("/incident/group", { cache: "no-store", headers: { "x-quiet": "1" } });
    if (r.ok && !r.redirected) {
      const { on, people } = await r.json(), now = Date.now();
      if (Array.isArray(people)) next = { state: "there", on, people: people.filter((p) => typeof p?.name === "string" && STANDS[p.stands]).map((p) => ({ ...p, at: Number.isFinite(p.age) ? now - p.age * 1000 : null })) };
    }
  } catch { /* The radio part or the hub doesn't answer. */ }
  // Old answers that can't be checked any more would look like new ones.
  roll = next;
}
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
// Something for the notebook only if they said it after the last entry there,
// or nobody has written yet how they are.
const news = (r, p) => MEANS[r.stands] && r.at && MEANS[r.stands] !== p.status && (!STATUS.includes(p.status) || r.at > (Date.parse(p.at) || 0) + MINUTE);

// Every 20 seconds: what other phones saved, and what the clock changes.
setInterval(async () => {
  if (!state || busy || document.hidden) return;
  const mine = turn;
  try {
    const [theirs] = await Promise.all([fetchSealed(version), askRoll()]);
    if (mine !== turn || busy) return;
    if (theirs?.bytes) { if (!(await adopt(theirs))) return; $("saved").textContent = "Changed by another phone " + when(iso()); }
    if ($("said").dataset.lost) { delete $("said").dataset.lost; say(); }
  } catch { if (mine === turn && !$("said").textContent) { say("The hub doesn't answer right now. You can read on, but nothing can be saved.", true); $("said").dataset.lost = "1"; } }
  if (state && mine === turn && atRest()) { focusKeep(); render(); }
}, 20000);

// ---- Building pages ----

const node = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
const div = (cls, ...kids) => { const n = node("div", null, cls); n.append(...kids.filter(Boolean)); return n; };
const button = (label, fn, cls = "quiet") => { const b = node("button", label, cls); b.type = "button"; b.onclick = () => run(fn); return b; };
const link = (label, href, cls = "button quiet") => { const a = node("a", label, cls); a.href = href; if (/^http/.test(href)) { a.target = "_blank"; a.rel = "noopener"; } return a; };
const pill = (text, tone = "") => node("span", text, "status-pill " + tone);
const go = (to, which = "") => { if (!keepTyping()) return; dirty = false; stopDevice(); tab = to; list = which; full = false; say(); render(); $("tabs").scrollIntoView({ block: "nearest" }); $("tabs").querySelector("[aria-current]").focus({ preventScroll: true }); };
function card(title, hint) { const c = node("section", null, "card"); if (title) c.append(node("h2", title)); if (hint) c.append(node("p", hint, "fine")); panel.append(c); return c; }
function fold(title, note, open) { const d = node("details"), s = node("summary"); s.append(node("b", title), " ", node("span", note || "")); d.append(s); d.dataset.name = title; d.open = opened.get(title) ?? !!open; d.ontoggle = () => opened.set(title, d.open); panel.append(d); return d; }
const opened = new Map();
function field(label, name, { type = "text", value = "", need = false, most = 200, choices, hint, min, max, step, wide } = {}) {
  const l = node("label", label, wide ? "wide" : ""), k = node(choices ? "select" : "input"); k.name = name; k.required = need;
  if (choices) for (const c of choices) k.add(Array.isArray(c) ? new Option(c[1], c[0]) : new Option(c, c));
  else {
    k.type = type; k.autocomplete = "off";
    if (type === "number") { k.min = min ?? 0; k.max = max ?? 1e6; k.step = step ?? "any"; k.inputMode = "decimal"; } else if (type === "text") k.maxLength = most;
    if (hint) k.placeholder = hint;
  }
  if (value !== "" && value != null) k.value = value;
  l.append(k); return l;
}
function form(label, fields, fn, cls = "pair few") {
  const f = node("form"); f.method = "post"; f.autocomplete = "off"; f.append(div(cls, ...fields), node("button", label));
  f.onsubmit = (e) => { e.preventDefault(); run(() => fn(Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])), f)); };
  return f;
}
let focusAt = null;
const focusable = () => [...document.querySelectorAll("#banner :is(button, a), #panel :is(button, a, input, select, summary)")];
function focusKeep() { const at = focusable().indexOf(document.activeElement); focusAt = at < 0 ? null : { at, tag: document.activeElement.tagName }; }
function download(name, data) {
  const a = node("a"); a.download = name; a.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const copyName = (what = "") => `life-raft-notebook-${what && what + "-"}${iso().slice(0, 10)}.lrf`;
const local = (t) => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * MINUTE).toISOString().slice(0, 16); };

function banner() {
  const b = node("section", null, "incident-now"), n = state.now; root.dataset.active = n ? "yes" : "no";
  // It fills most of a phone, so the other tabs go without it while all is quiet.
  $("banner").hidden = !n && tab !== "now";
  const text = div("", node("p", n ? "Going on now" : "All quiet", "kicker fine"));
  const h = node("h2", n ? KINDS[n.kind]?.[0] || "Something else" : "Nothing going on"); h.tabIndex = -1; text.append(h);
  if (n) text.append(node("p", `Day ${Math.floor((Date.now() - Date.parse(n.began)) / DAY) + 1}, since ${when(n.began)} (${span(Date.now() - Date.parse(n.began))})`));
  else text.append(node("p", "Start here when something happens. The right first steps come up, and the clock runs."));
  b.append(text);
  if (n) b.append(button("End it", () => {
    if (!confirm("End it? Everything stays in the notebook. Only the ticks of the first steps, and of the lists that you used for it, are cleared for the next time.")) return;
    return commit((s) => {
      if (!s.now) return;
      const used = allLists(s).filter((l) => l.since && l.kind !== "after" && (l.incident === s.now.kind || Date.parse(l.since) >= Date.parse(s.now.began)));
      s.past.unshift({ ...s.now, ended: iso(), lists: used.map((l) => [l.title, l.done, l.steps.length]) }); s.past = s.past.slice(0, 50); s.now = null; s.tasks = {};
      for (const l of used) clear(s, l.key);
    }, "It's over: " + (KINDS[n.kind]?.[0] || ""));
  }));
  else {
    const row = div("kinds");
    for (const [kind, [name]] of Object.entries(KINDS)) row.append(button(name, () => {
      if (!keepTyping()) return; tab = "now"; dirty = false;
      return commit((s) => { if (s.now) return; s.now = { kind, began: iso() }; s.tasks = {}; for (const l of allLists(s)) if (l.kind === "after" || (l.incident === kind && l.since && Date.now() - Date.parse(l.since) > DAY)) clear(s, l.key); }, "Started: " + name);
    }));
    b.append(row);
  }
  $("banner").replaceChildren(b);
}

const stockLeft = () => state.stock.map((i) => ({ i, l: left(i) })).filter((x) => x.l.days !== null).sort((a, b) => a.l.days - b.l.days);
function worries() {
  const list = [], add = (tone, text, to, which = "") => list.push({ tone, text, to, which });
  for (const p of state.people) {
    if (p.status === "Needs help") add("crit", `${p.name} needs help${p.where ? ", " + p.where : ""}`, "people");
    if (late(p)) add("crit", `${p.name} was expected ${when(p.next)}`, "people");
    else if (p.status === "No contact") add("warn", `No contact with ${p.name}`, "people");
  }
  for (const l of allLists()) {
    const late = l.steps.filter((x) => overdue(l, x)), asked = late.filter((x) => x.remind), rest = late.length - asked.length;
    for (const x of asked) add("crit", `Reminder: ${brief(x.text)}`, "lists", l.key);
    if (rest) add("warn", `${l.title}: ${PLURAL(rest, "step")} should be done by now`, "lists", l.key);
  }
  for (const { i, l } of stockLeft()) if (l.tone) add(l.tone, l.days ? `${i.name} lasts ${days(l.days)}` : `${i.name} is used up, by the count`, "supplies");
  const f = forecast(state.power);
  if (f?.old) add("warn", "The battery's reading is too old", "power");
  else if (f && f.empty) add(f.empty - Date.now() < 6 * HOUR ? "crit" : "warn", f.empty <= Date.now() ? "The battery is empty, by the forecast" : `The battery is empty around ${when(f.empty)}`, "power");
  return list;
}
const days = (d) => (d < 2 ? `${short(Math.round(d * 24))} h` : `${short(Math.floor(d * 10) / 10)} days`);

function glance() {
  const g = div("glance"), tile = (label, value, note, to, tone = "") => {
    const b = button("", () => go(to), "vital-tile"); if (tone) b.dataset.tone = tone;
    b.append(node("span", label, "vital-top"), node("strong", value, "vital-val"), node("span", note, "vital-sub")); g.append(b);
  };
  const p = state.people, safe = p.filter((x) => x.status === "Safe" && !late(x)).length, next = p.filter((x) => x.next && !late(x)).map((x) => x.next).sort()[0];
  tile("People", p.length ? `${safe} of ${p.length} safe` : "Add them", p.some(late) ? `${p.filter(late).length} overdue` : next ? "Next check-in " + when(next) : "Everybody, and the pets", "people", p.some((x) => late(x) || x.status === "Needs help") ? "crit" : p.length && safe < p.length ? "warn" : "");
  const s = stockLeft()[0];
  tile("Runs out first", s ? days(s.l.days) : "Count them", s ? s.i.name : "Water, food, medicine", "supplies", s?.l.tone);
  const f = forecast(state.power);
  tile("Battery", !f ? "Not set up" : f.old ? "Read it again" : f.empty ? (f.empty <= Date.now() ? "Empty" : "Until " + new Date(f.empty).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : "Lasts the night", !f ? "How long it lasts" : f.old ? "The last one is too old" : `About ${Math.round((f.now / f.size) * 100)}% now`, "power", f && (f.old || f.empty) ? "warn" : "");
  const done = HANDS.filter(([k]) => state.checks[k] && fresh(state.checks[k])).length;
  tile("Checked by hand", `${done} of ${HANDS.length}`, "In the last 24 hours", "ready", "");
  panel.append(g);
}

function tick(where, label, on, change, extra) {
  const l = node("label", null, "tick"), box = node("input"); box.type = "checkbox"; box.checked = on; box.dataset.free = "";
  box.onchange = () => run(async () => { try { await change(box.checked); } catch (e) { box.checked = on; throw e; } });
  l.append(box, node("span", label)); const r = div("tickrow", l, extra); where.append(r); return r;
}
const leads = (to) => !to ? null : to.guide ? link("Guide", root.dataset.guide + to.guide, "more") : to.href ? link("Open", to.href, "more") : (() => { const b = button("Open", () => go(to.tab), "more"); return b; })();
function writeDown(where) {
  where.append(form("Write it down", [field("What happened?", "text", { need: true, most: 350, hint: "Power flickered, called the neighbors…" })], (d, f) => commit(() => {}, d.text), ""));
}

const PAGES = {
  now: ["Now", () => {
    const list = worries();
    if (list.length) {
      const c = card("Look at this first"); c.classList.add("worries"); const ul = node("ul");
      for (const w of list) { const li = node("li"), b = button(w.text, () => go(w.to, w.which), "worry"); b.dataset.tone = w.tone; li.append(b); ul.append(li); }
      c.append(ul);
    }
    glance();
    if (state.now) {
      const steps = FIRST[state.now.kind] || FIRST.other, done = steps.filter(([k]) => state.tasks[k]).length;
      const c = card(`First steps, ${done} of ${steps.length} done`), bar = node("progress"); bar.max = steps.length; bar.value = done; bar.setAttribute("aria-label", "First steps done"); c.append(bar);
      for (const [k, text, to] of steps) tick(c, text, !!state.tasks[k], (on) => commit((s) => { if (on) s.tasks[k] = iso(); else delete s.tasks[k]; }, (on ? "Done: " : "Open again: ") + text), leads(to));
      const whole = LISTS.find((l) => l.incident === state.now.kind), l = whole && listOf(whole.id);
      if (l) c.append(button(`The whole list: ${l.title}, ${l.done} of ${l.steps.length} done`, () => go("lists", l.key)));
    }
    const c = card("Journal"); writeDown(c); entries(c, state.events.slice(0, 5));
    if (state.events.length > 5) c.append(button("The whole journal", () => go("journal")));
  }],
  people: ["People", () => {
    if (!state.people.length) card("Who belongs to your household?", "Add everybody, and the pets. Then one tap says who is safe.");
    const order = (p) => (p.status === "Needs help" ? 0 : late(p) ? 1 : p.status === "No contact" ? 2 : p.status === "Safe" ? 4 : 3);
    for (const p of [...state.people].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))) {
      const tone = late(p) || p.status === "Needs help" ? "crit" : p.status === "No contact" ? "warn" : p.status === "Safe" ? "ok" : "";
      const c = card(); c.classList.add("person"); if (tone) c.dataset.tone = tone;
      const head = div("line", node("h2", p.name), pill(p.status || "Not checked in", { crit: "bad", warn: "look", ok: "good" }[tone] || "")); c.append(head);
      const facts = [p.where, p.at && `updated ${when(p.at)}`].filter(Boolean).join(", "); if (facts) c.append(node("p", facts, "fine"));
      if (p.next) c.append(node("p", (late(p) ? "Was expected " : "Next check-in ") + when(p.next), late(p) ? "overdue" : "fine"));
      const row = div("quick"); row.setAttribute("role", "group"); row.setAttribute("aria-label", "How is " + p.name + "?");
      for (const st of STATUS) {
        const b = button(st, () => commit((s) => { const x = s.people.find((q) => q.id === p.id); if (!x) return; x.status = st; x.at = iso(); if (late(x) && (st === "Safe" || st === "On the way")) x.next = ""; }, `${p.name}: ${st}`), p.status === st ? "" : "quiet");
        b.setAttribute("aria-pressed", String(p.status === st)); row.append(b);
      }
      c.append(row);
      const d = node("details"), sum = node("summary", "Place, next check-in"); d.dataset.name = "p" + p.id; d.open = opened.get("p" + p.id) || false; d.ontoggle = () => opened.set("p" + p.id, d.open); d.append(sum);
      const f = form("Save", [field("Name", "name", { value: p.name, need: true, most: 50 }), field("Where", "where", { value: p.where, most: 120 }), field("Next check-in", "next", { type: "datetime-local", value: p.next ? local(p.next) : "" })],
        (v) => { opened.set("p" + p.id, false); return commit((s) => { const x = s.people.find((q) => q.id === p.id); if (x) Object.assign(x, v, { next: v.next ? new Date(v.next).toISOString() : "", at: iso() }); }, `${v.name}${v.where ? ", " + v.where : ""}${v.next ? ", next check-in " + when(v.next) : ""}`); });
      const hours = div("quick"); for (const h of [1, 3, 12]) hours.append(button(`In ${h} h`, () => { f.elements.next.value = local(Date.now() + h * HOUR); dirty = true; })); f.lastChild.before(hours);
      d.append(f, button("Take off the list", () => confirm(`Take ${p.name} off the list?`) && commit((s) => { s.people = s.people.filter((q) => q.id !== p.id); }, "Taken off the list: " + p.name)));
      c.append(d);
    }
    if (roll.state === "away") card("Answers over LoRa", "The part of the hub that looks after radios doesn't answer right now.");
    else if (roll.people.length) {
      const c = card("Answers over LoRa", roll.on ? "The hub is asking your group whether they are OK." : "What your group last answered."); c.id = "roll";
      for (const r of roll.people) {
        const [word, tone] = STANDS[r.stands], old = r.at && Date.now() - r.at > OLD, mine = state.people.filter((p) => sameName(p.name, r.name));
        const row = div("line", node("b", r.name), pill(word, old && tone === "good" ? "look" : tone)); c.append(row);
        if (r.at) c.append(node("p", `${r.marked ? "You marked them" : "They said so"} ${when(new Date(r.at).toISOString())}${old ? ", long ago" : ""}`, "fine"));
        if (mine.length === 1 && news(r, mine[0])) c.append(div("buttons", button(`Write "${MEANS[r.stands]}" into the notebook`, () => commit((s) => { const x = s.people.find((q) => q.id === mine[0].id); if (!x) return; x.status = MEANS[r.stands]; x.at = new Date(r.at).toISOString(); if (late(x) && r.stands !== "trouble") x.next = ""; }, `${mine[0].name}: ${MEANS[r.stands]}, over LoRa`))));
      }
      c.append(div("buttons", link("Ask over LoRa", "/messages/group")));
    }
    if (state.people.length > 1) {
      const c = card(); c.append(div("buttons", button("Everybody is safe", () => commit((s) => { for (const x of s.people) { x.status = "Safe"; x.at = iso(); if (late(x)) x.next = ""; } }, "Everybody is safe"), ""), button("Print this sheet", () => print()), link("Ask over LoRa", "/messages/group")));
    }
    const c = card("Add somebody");
    c.append(form("Add", [field("Name, or a pet's name", "name", { need: true, most: 50 }), field("Where", "where", { most: 120 })], (v) => {
      if (state.people.some((p) => p.name.toLowerCase() === v.name.toLowerCase())) throw Error(v.name + " is on the list already.");
      return commit((s) => s.people.push({ id: id(), name: v.name, where: v.where, status: "", next: "", at: iso() }), "Added: " + v.name);
    }));
  }],
  supplies: ["Supplies", () => {
    const data = root.dataset, people = Number(data.people) || 0;
    if (people && (data.water || data.meals)) {
      const c = card("From your Supplies list", `${[data.water && `${data.water} ${AMOUNT} of water`, data.meals && data.meals + " meals"].filter(Boolean).join(" and ")}, for ${PLURAL(people, "person", "people")}. Counted with ${METRIC ? "4 liters" : "one gallon"} and three meals a day for each.`);
      c.append(div("buttons", button("Take these numbers", () => {
        const from = [["water", data.water, people * A_DAY], ["meals", data.meals, people * 3]].filter(([, have]) => have);
        if (from.some(([k]) => state.stock.some((i) => i.id === k)) && !confirm("This puts the numbers of the list in the place of the ones here.")) return;
        return commit((s) => { for (const [k, have, use] of from) { const o = OFFERS.find((x) => x[0] === k), at = s.stock.findIndex((i) => i.id === k), item = { id: k, name: o[1], unit: o[2], step: o[3], have: Number(have), use, at: iso() }; if (at < 0) s.stock.push(item); else s.stock[at] = item; } }, "Took water and food from the Supplies list");
      }), link("See the list", "/supplies")));
    }
    for (const i of state.stock) {
      const l = left(i), c = card(); c.classList.add("runway"); if (l.tone) c.dataset.tone = l.tone;
      c.append(div("line", node("h2", i.name), node("strong", l.days === null ? "—" : days(l.days), "days")));
      const bar = node("progress"); bar.max = 7; bar.value = l.days === null ? 0 : Math.min(7, l.days); bar.setAttribute("aria-label", `${i.name}, out of a week`); c.append(bar);
      c.append(node("p", l.have === null ? "Count it below." : `${short(l.have)} ${i.unit} counted ${when(i.at)}${l.unknown ? ". Say below how much goes in a day." : `, ${short(l.use)} a day${state.now ? `. About ${short(Math.floor(l.guess * 10) / 10)} left now` : ""}`}`, "fine"));
      const step = num(i.step) || 1, change = (by) => commit((s) => {
        const x = s.stock.find((q) => q.id === i.id); if (!x) return; x.have = Math.max(0, Math.round(((num(x.have) || 0) + by) * 100) / 100); x.at = iso();
      }, { text: `${i.name}: counted ${short(Math.max(0, (num(state.stock.find((q) => q.id === i.id)?.have) || 0) + by))} ${i.unit}`, same: "s" + i.id });
      const less = button("−" + short(step), () => change(-step)), more = button("+" + short(step), () => change(step));
      less.setAttribute("aria-label", `${i.name}: ${short(step)} less`); more.setAttribute("aria-label", `${i.name}: ${short(step)} more`); less.disabled = !l.have;
      c.append(div("quick", less, more));
      const d = node("details"); d.dataset.name = "s" + i.id; d.open = opened.get("s" + i.id) ?? l.days === null; d.ontoggle = () => opened.set("s" + i.id, d.open); d.append(node("summary", "Count it again, or change it"));
      d.append(form("Save", [field(`How many ${i.unit} are left`, "have", { type: "number", value: i.have, need: true }), field("Used in a day, by everybody", "use", { type: "number", value: i.use }), field("Name", "name", { value: i.name, need: true, most: 40 }), field("Unit", "unit", { value: i.unit, need: true, most: 20 })],
        (v) => { opened.set("s" + i.id, false); return commit((s) => { const x = s.stock.find((q) => q.id === i.id); if (x) Object.assign(x, { name: v.name, unit: v.unit, have: num(v.have), use: num(v.use), at: iso() }); }, { text: `${v.name}: counted ${v.have} ${v.unit}`, same: "s" + i.id }); }),
        button("Take off the list", () => confirm(`Take ${i.name} off the list?`) && commit((s) => { s.stock = s.stock.filter((q) => q.id !== i.id); }, "Taken off the list: " + i.name)));
      c.append(d);
    }
    if (state.now && stockLeft().length) panel.append(node("p", "The days run down by themselves while something is going on. Count again now and then, and the numbers are right again.", "fine"));
    const c = card("Add something to count"), offers = OFFERS.filter(([k]) => !state.stock.some((i) => i.id === k)), add = (k, name, unit, step) => commit((s) => { if (!s.stock.some((i) => i.id === k)) s.stock.push({ id: k, name, unit, step, have: null, use: null, at: iso() }); }, "Counting: " + name);
    if (offers.length) c.append(div("quick", ...offers.map((o) => button(o[1], () => add(...o)))));
    c.append(form("Add", [field("Something else", "name", { need: true, most: 40, hint: "Propane" }), field("Unit", "unit", { need: true, most: 20, hint: "bottles" })], (v) => add(id(), v.name, v.unit, 1)));
  }],
  power: ["Power", () => {
    const p = state.power, f = forecast(p, { less, cloudy });
    if (f?.old) card("Read the battery again", `The last reading is from ${when(p.at)}. That is too old for a forecast.`);
    else if (f) {
      const c = card(f.empty ? (f.empty <= Date.now() ? "The battery is empty, by the forecast" : `Empty around ${when(f.empty)}`) : "The battery lasts through the next 30 hours"); c.dataset.tone = f.empty ? "warn" : "ok";
      c.append(node("p", `${Math.round(f.load)} watts used all the time. ${f.solar ? `${Math.round(f.solar)} Wh from the sun in a day.` : "Nothing from the sun."} ${f.empty ? "" : `Lowest around ${when(f.low.t)}, with ${Math.round((f.low.wh / f.size) * 100)}%.`}`, "fine"), chart(f));
      const a = button("Use 40% less", () => { less = !less; focusKeep(); render(); }), b = button("No sun tomorrow", () => { cloudy = !cloudy; focusKeep(); render(); }); a.setAttribute("aria-pressed", less); b.setAttribute("aria-pressed", cloudy);
      c.append(node("p", "What if?", "small-head"), div("quick what-if", a, b));
      if (f.age > 12 * HOUR) c.append(node("p", `The reading is ${span(f.age)} old. Read the battery again for a better forecast.`, "overdue"));
      const car = num(p.car), keep = num(p.keep), day = f.solar - f.load * 24, dl = node("dl", null, "facts");
      const fact = (k, v) => dl.append(node("dt", k), node("dd", v));
      fact("In the battery now", `about ${Math.round(f.now)} of ${Math.round(f.size)} Wh`); fact("Without any sun", `${short(Math.floor((f.now / f.load) * 10) / 10)} h from now`); fact("Sun minus use, in a day", `${day > 0 ? "+" : ""}${Math.round(day)} Wh`);
      if (num(p.today) !== null) fact("Sun so far, at the reading", `${short(num(p.today))} Wh`);
      if (car !== null) fact("Car", `${short(car)}%${keep !== null ? (car >= keep ? `, ${short(car - keep)} points above what you keep for driving` : `, ${short(keep - car)} points below what you keep for driving`) : ""}`);
      c.append(dl);
    }
    const c = card(p.at ? "Read it again" : "How long does the battery last?", p.at ? `Last reading ${when(p.at)}.` : "For a power station or a home battery. Its display and its label have all of these.");
    c.append(form("Save the reading", [
      field("Charge now (%)", "charge", { type: "number", max: 100, need: true, value: p.charge }), field("Used now (watts)", "watts", { type: "number", need: true, value: p.watts, min: 0.1 }),
      field("Size when full (Wh)", "size", { type: "number", need: true, value: p.size, min: 1 }), field("Solar on a usual day (Wh)", "solar", { type: "number", value: p.solar }),
      field("Solar so far today (Wh)", "today", { type: "number" }), field("Car's charge (%)", "car", { type: "number", max: 100, value: p.car }), field("Keep in the car (%)", "keep", { type: "number", max: 100, value: p.keep }),
    ], (v) => { less = cloudy = false; return commit((s) => { s.power = { ...v, at: iso() }; }, `Battery: ${v.charge}%, ${v.watts} W used`); }));
    c.append(node("p", "A forecast is only as good as its numbers. Cold and age make a battery smaller.", "fine"));
  }],
  places: ["Places", () => {
    for (const p of state.places) {
      const c = card(); c.append(div("line", node("h2", p.name), node("span", `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`, "fine")));
      if (p.note) c.append(node("p", p.note));
      c.append(div("quick", link("Show on the map", "/map?from=" + encodeURIComponent(p.lat.toFixed(5) + "," + p.lon.toFixed(5))), button("Take off", () => confirm(`Take ${p.name} off the list?`) && commit((s) => { s.places = s.places.filter((q) => q.id !== p.id); }, "Place taken off: " + p.name))));
    }
    const c = card("Save a place", "Where to meet, where to go, where there is water. The map leaves the position in this browser's history.");
    const f = form("Save the place", [field("Name", "name", { need: true, most: 60, hint: "Where we meet" }), field("Latitude", "lat", { type: "number", min: -90, max: 90, need: true, hint: "40.01500" }), field("Longitude", "lon", { type: "number", min: -180, max: 180, need: true, hint: "-105.27050" }), field("Note", "note", { wide: true, most: 200 })],
      (v) => commit((s) => s.places.unshift({ id: id(), name: v.name, note: v.note, lat: Number(v.lat), lon: Number(v.lon) }), "Place saved: " + v.name));
    const fill = (at) => { if (!f.isConnected) return; f.elements.lat.value = at.lat.toFixed(5); f.elements.lon.value = at.lon.toFixed(5); dirty = true; say("Position found" + (at.utc ? `, ${at.utc}` : "") + ". Give it a name and save it."); };
    const tools = div("quick");
    if (navigator.geolocation) tools.append(button("Where I am", () => { say("Looking for your position…"); navigator.geolocation.getCurrentPosition((x) => fill({ lat: x.coords.latitude, lon: x.coords.longitude }), () => say("This device doesn't give its position. Type the numbers.", true), { timeout: 20000, enableHighAccuracy: true, maximumAge: 0 }); }));
    if (navigator.serial) {
      const speed = node("select"); speed.dataset.free = ""; speed.setAttribute("aria-label", "Speed of the GPS receiver"); for (const n of [9600, 4800, 38400, 115200]) speed.add(new Option(n + " baud", n));
      tools.append(button("USB GPS receiver", () => serial(+speed.value, fill)), speed);
    }
    f.prepend(tools); c.append(f);
  }],
  lists: ["Lists", () => {
    const l = list && listOf(list);
    if (l) return oneList(l);
    const lists = allLists(), row = (where, l) => {
      const b = button("", () => go("lists", l.key), "list-row"), late = l.steps.filter((x) => overdue(l, x)).length;
      b.append(node("b", l.title), node("small", l.since ? `${l.done} of ${l.steps.length} done, since ${when(l.since)}${late ? `. ${PLURAL(late, "step")} should be done by now` : ""}` : l.lead)); if (late) b.dataset.tone = "warn"; where.append(b);
    };
    const group = (title, hint, these) => { if (!these.length) return; const c = card(title, hint); for (const l of these) row(c, l); };
    group("In use", "", lists.filter((l) => l.since));
    group("When something happens", "Open one, and give each step to somebody. Everybody with the passphrase sees what is done.", lists.filter((l) => !l.since && l.kind === "during"));
    group("Getting ready", "", lists.filter((l) => !l.since && l.kind === "before"));
    group("Afterwards", "", lists.filter((l) => !l.since && l.kind === "after"));
    group("Your own", "", lists.filter((l) => !l.since && l.kind === "own"));
    const c = card("Write a list of your own", "Start with an empty one, or with a copy of another one that you change.");
    c.append(form("Make it", [field("Name", "name", { need: true, most: 60, hint: "Closing the cabin" }), field("Start with", "from", { choices: [["", "An empty list"], ...lists.map((l) => [l.key, l.title])] })], async (v) => {
      const key = id(), from = v.from && listOf(v.from);
      await commit((s) => { Object.assign(mine(s, key), { name: v.name, more: from ? from.steps.map((x) => ({ id: id(), text: x.text, part: x.part })) : [] }); }, "New list: " + v.name);
      if (state && state.lists[key]) go("lists", key);
    }));
  }],
  journal: ["Journal", () => {
    const c = card("What happened", `The latest ${EVENTS} lines, with this device's clock. Changes in the other parts are written down by themselves.`); writeDown(c);
    if (state.events.length) c.append(div("buttons", button("Save as a text file", () => {
      if (confirm("The text file isn't sealed. Anybody who gets it can read it. Save it?")) download(`journal-${iso().slice(0, 10)}.txt`, state.events.map((e) => `${new Date(e.at).toLocaleString()}  ${e.text}`).reverse().join("\r\n"));
    })));
    entries(c, state.events, true);
    if (state.past.length) { const d = fold("Earlier", PLURAL(state.past.length, "time")), ul = node("ul", null, "events"); for (const p of state.past) { const li = node("li"); li.append(node("time", when(p.began)), node("span", [`${KINDS[p.kind]?.[0] || "Something else"}, ${span(Date.parse(p.ended) - Date.parse(p.began))}`, ...(p.lists || []).map(([title, done, of]) => `${title}: ${done} of ${of} done`)].join(". "))); ul.append(li); } d.append(ul); }
  }],
  ready: ["Ready?", () => {
    const c = card("Checked by hand", "Do these with the real things. A tick counts for 24 hours, so an old one never looks fresh.");
    for (const [k, text] of HANDS) {
      const at = state.checks[k], ok = at && fresh(at);
      tick(c, text, !!ok, (on) => commit((s) => { if (on) s.checks[k] = iso(); else delete s.checks[k]; }, (on ? "Checked: " : "Not checked any more: ") + text), pill(ok ? when(at) : at ? "Last " + when(at) : "Never", ok ? "good" : at ? "look" : ""));
    }
    panel.append(node("p", "The hub's own checks are further down on this page.", "fine"));
  }],
  more: ["More", () => {
    let c = card("A copy of the notebook", "It stays sealed, and opens with the same passphrase. The hub's own backup has the notebook in it too.");
    c.append(div("buttons", button("Save a copy (.lrf)", () => download(copyName(), sealed), ""), button("Print the household's sheet", () => print())));
    c = card("Pass a file to another owner", "One file of up to 1 MB, sealed in the notebook. Guests never see it.");
    if (state.file) { const x = state.file; c.append(node("p", `${x.name}, ${Math.max(1, Math.round(x.size / 1024))} KB`, "strong"), div("quick", button("Save it here", () => download(x.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_"), Uint8Array.from(atob(x.data), (ch) => ch.charCodeAt(0))), ""), button("Take it out", () => confirm("Take the file out of the notebook?") && commit((s) => { s.file = null; }, "File taken out: " + x.name)))); }
    c.append(form(state.file ? "Put this one in its place" : "Put it in", [field("File", "pick", { type: "file", need: true })], async (v) => {
      const f = v.pick, mine = turn; if (!f?.size || f.size > FILE) throw Error("Choose a file of up to 1 MB.");
      const bytes = new Uint8Array(await f.arrayBuffer()); let text = ""; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      if (mine === turn) return commit((s) => { s.file = { name: f.name.slice(0, 120), size: f.size, data: btoa(text) }; }, "File put in: " + f.name.slice(0, 120));
    }, ""));
    weather();
    c = card("Locking"); const pick = field("Lock when nobody touches it for", "minutes", { choices: [[5, "5 minutes"], [15, "15 minutes"], [60, "1 hour"]], value: state.minutes }); pick.firstElementChild.dataset.free = "";
    pick.firstElementChild.onchange = (e) => { const n = Number(e.target.value); run(async () => { await commit((s) => { s.minutes = n; }); touch(); }); }; c.append(pick);
    const d = node("details"); d.append(node("summary", "Change the passphrase"), form("Change it", [field("New passphrase", "one", { type: "password", need: true }), field("The same again", "two", { type: "password", need: true })], (v, f) => change(f), "pair"), node("p", "Copies that you saved before still open with the old one.", "fine")); c.append(d);
  }],
};
// One list, with everything that the household wrote to it.
function oneList(l) {
  const top = card(l.title, l.lead), bar = node("progress"); top.prepend(button("‹ All lists", () => go("lists"), "more"));
  bar.max = l.steps.length || 1; bar.value = l.done; bar.setAttribute("aria-label", "Steps done");
  top.append(bar, node("p", `${l.done} of ${l.steps.length} done${l.since ? `, since ${when(l.since)}` : ""}`, "strong"));
  if (!l.since && l.steps.some((x) => x.by || x.at)) top.append(node("p", "Some steps have a time. It counts from the first tick, or from here:", "fine"), div("quick", button("Start the clock now", () => commit((s) => start(s, l.key), "Started the list: " + l.title), "")));
  for (const [part, name] of PARTS) {
    const steps = l.steps.filter((x) => x.part === part); if (!steps.length) continue;
    const c = card(name); c.dataset.part = part;
    for (const x of steps) oneStep(c, l, x);
  }
  const paper = (all) => { full = all; sheet(); print(); }, c = card("This list");
  c.append(div("quick",
    button("Print it", () => paper(false)), button("Print it with names and notes", () => paper(true)),
    l.since && button("Start over", () => confirm("Clear all ticks, times and reminders of this list? Who does what, your notes and your own steps stay.") && commit((s) => clear(s, l.key), "Started over: " + l.title)),
    l.kind === "own" ? button("Delete this list", async () => { if (!confirm(`Delete the list "${l.title}"?`)) return; await commit((s) => { delete s.lists[l.key]; }, "List deleted: " + l.title); if (state) go("lists"); })
      : link("Where the steps come from", `/checklists/${l.key}#sources`)));
  c.append(node("p", "Add a step", "small-head"), form("Add it", [field("What has to be done?", "text", { need: true, most: 240, wide: true }), field("When?", "part", { choices: PARTS })], (v) => commit((s) => { mine(s, l.key).more.push({ id: id(), text: v.text, part: v.part }); }, `${l.title}: new step ${quote(v.text)}`)));
  if (l.out.length) {
    const d = fold("Left out", PLURAL(l.out.length, "step"));
    for (const x of l.out) d.append(div("line", node("span", x.text), button("Put it back", () => commit((s) => { const o = mine(s, l.key); o.off = o.off.filter((k) => k !== x.id); }, `${l.title}: put back ${quote(x.text)}`))));
  }
}
function oneStep(where, l, x) {
  const [to, which] = (x.to || "").split("/"), edit = (change, event) => commit((s) => change((mine(s, l.key).steps[x.id] ??= {})), event && `${l.title}: ${event}`);
  let way = null;
  if (to === "desk") way = button("Open", () => go(which), "more");
  else if (to === "list") way = button("Open", () => go("lists", which), "more");
  else if (x.href) way = link(to === "guide" ? "Guide" : "Open", x.href, "more");
  if (way) way.setAttribute("aria-label", x.place.startsWith(way.textContent) ? x.place : `Open: ${x.place}`);
  const row = tick(where, x.text, !!x.done, (on) => commit((s) => { const o = on ? start(s, l.key) : mine(s, l.key), y = (o.steps[x.id] ??= {}); if (on) y.done = iso(); else delete y.done; }, `${l.title}: ${on ? "done" : "open again"}, ${quote(x.text)}`), way);
  const who = state.people.find((p) => p.id === x.who), t = due(l, x), facts = [];
  if (x.done) facts.push(pill("Done " + when(x.done), "good"));
  else if (t) facts.push(pill(x.remind ? "Reminder " + when(t) : x.at ? "From " + when(t) : "By " + when(t), overdue(l, x) ? "bad" : ""));
  else if (x.within || x.after) facts.push(pill(x.within ? "Within " + x.within : "After " + x.after));
  if (who) facts.push(pill(who.name, "look"));
  if (x.note) facts.push(node("span", x.note, "step-note"));
  const d = node("details"), name = "l" + l.key + x.id; d.className = "step-more"; d.open = opened.get(name) || false; d.ontoggle = () => opened.set(name, d.open);
  const s = node("summary", "Who, note"); s.setAttribute("aria-label", `Who, note, reminder: ${x.text}`);
  d.append(s, form("Save", [
    field("Who does it", "who", { choices: [["", "Nobody yet"], ...state.people.map((p) => [p.id, p.name])], value: who ? who.id : "" }), field("Note", "note", { value: x.note, most: 300 }),
    field("Remind me", "remind", { type: "datetime-local", value: x.remind ? local(x.remind) : "" })], (v) => {
    if (v.remind) wakeSound();
    opened.set(name, false); const p = state.people.find((q) => q.id === v.who);
    return edit((y) => { Object.assign(y, { who: v.who, note: v.note, remind: v.remind ? new Date(v.remind).toISOString() : "" }); }, p ? `${p.name} does ${quote(x.text)}` : `changed ${quote(x.text)}`);
  }, "pair"), node("p", state.people.length ? "A reminder rings only while this notebook is open somewhere." : "Add your people first, then you can give steps to them. A reminder rings only while this notebook is open somewhere.", "fine"),
  button(x.own ? "Delete this step" : "Leave this step out", () => commit((s) => { const o = mine(s, l.key); if (x.own) { o.more = o.more.filter((y) => y.id !== x.id); delete o.steps[x.id]; } else o.off.push(x.id); }, `${l.title}: ${x.own ? "deleted" : "left out"} ${quote(x.text)}`)));
  row.after(div("step-facts", ...facts, d));
}
async function change(f) {
  const pass = f.elements.one.value; if (pass.trim().length < 12) throw Error("Take at least 12 letters."); if (pass !== f.elements.two.value) throw Error("The two passphrases aren't the same.");
  if (busy) return; busy = true; const mine = turn; say("One moment…");
  try {
    const s = crypto.getRandomValues(new Uint8Array(16)), secret = await derive(pass, s), next = structuredClone(state); log(next, "Passphrase changed");
    const bytes = await seal(secret, s, next), saved = await send(bytes, version); if (mine !== turn) return;
    if (!saved) throw Error("Another phone saved something just now. The passphrase is still the old one. Try again in a moment.");
    key = secret; salt = s; state = next; sealed = bytes; version = saved; dirty = false; say("The passphrase is changed. Write the new one on paper."); render();
  } finally { busy = false; }
}
function entries(where, list, all = false) {
  if (!list.length) return; const ul = node("ul", null, "events");
  for (const e of list) { const li = node("li"); li.append(node("time", when(e.at)), node("span", e.text)); if (all) { const b = button("×", () => confirm("Take this line out of the journal?") && commit((s) => { s.events = s.events.filter((x) => x.id !== e.id); }), "out"); b.setAttribute("aria-label", "Take out: " + e.text); li.append(b); } ul.append(li); }
  where.append(ul);
}

// ---- The battery's picture ----

function chart(f) {
  const NS = "http://www.w3.org/2000/svg", W = 360, H = 150, L = 34, R = 8, T = 10, B = 24, start = f.points[0].t, end = f.points.at(-1).t;
  const x = (t) => L + ((t - start) / (end - start)) * (W - L - R), y = (wh) => T + (1 - wh / f.size) * (H - T - B);
  const el = (tag, attrs, text) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text) n.textContent = text; return n; };
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "forecast", role: "img", "aria-label": `Battery over the next 30 hours, from ${Math.round((f.now / f.size) * 100)}% now. ${f.empty ? "Empty around " + when(f.empty) : `Lowest ${Math.round((f.low.wh / f.size) * 100)}% around ${when(f.low.t)}`}.` });
  const day = new Date(start); day.setHours(0, 0, 0, 0);
  for (let d = -1; d < 3; d++) {
    const at = (n, m) => { const t = new Date(day); t.setDate(t.getDate() + n); t.setMinutes(m); return t.getTime(); };
    const from = Math.max(start, at(d, f.set)), to = Math.min(end, at(d + 1, f.rise));
    if (to > from) { svg.append(el("rect", { x: x(from), y: T, width: x(to) - x(from), height: H - T - B, class: "night" })); if (to - from > 5 * HOUR) svg.append(el("text", { x: (x(from) + x(to)) / 2, y: T + 12, "text-anchor": "middle" }, "night")); }
  }
  for (const pct of [0, 50, 100]) svg.append(el("line", { x1: L, x2: W - R, y1: y((f.size * pct) / 100), y2: y((f.size * pct) / 100), class: "rule" }), el("text", { x: L - 5, y: y((f.size * pct) / 100) + 3.5, "text-anchor": "end" }, pct + "%"));
  const line = f.points.map((p) => `${x(p.t).toFixed(1)},${y(p.wh).toFixed(1)}`);
  svg.append(el("path", { d: `M${L},${y(0)}L${line.join("L")}L${W - R},${y(0)}Z`, class: "area" }), el("polyline", { points: line.join(" "), class: "curve" }));
  const first = new Date(start); first.setMinutes(0, 0, 0); while (first.getTime() < start || first.getHours() % 6) first.setHours(first.getHours() + 1);
  for (const t = first; t.getTime() < end; t.setHours(t.getHours() + 6)) if (x(t.getTime()) > L + 34 && x(t.getTime()) < W - 18) svg.append(el("text", { x: x(t.getTime()), y: H - 8, "text-anchor": "middle" }, t.toLocaleTimeString([], { hour: "numeric" })));
  svg.append(el("text", { x: L, y: H - 8 }, "now"));
  const mark = f.empty && f.empty > start && f.empty < end ? { t: f.empty, wh: 0 } : f.empty ? null : f.low; if (mark) svg.append(el("circle", { cx: x(mark.t), cy: y(mark.wh), r: 4.5, class: "mark" }));
  return svg;
}

// ---- Things that are plugged in ----

function nmea(line) {
  const m = /^\$(..RMC,[^*]+)\*([\da-f]{2})$/i.exec(line.trim()); if (!m) return null;
  let sum = 0; for (const ch of m[1]) sum ^= ch.charCodeAt(0);
  const a = m[1].split(","); if (sum !== parseInt(m[2], 16) || a[2] !== "A" || !/^\d{4}(\.\d+)?$/.test(a[3]) || !/^\d{5}(\.\d+)?$/.test(a[5])) return null;
  const read = (raw, side) => { const deg = Math.floor(Number(raw) / 100); return (deg + (Number(raw) - 100 * deg) / 60) * ("SW".includes(side) ? -1 : 1); };
  const lat = read(a[3], a[4]), lon = read(a[5], a[6]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon, utc: a[1].slice(0, 6).replace(/(..)(..)(..)/, "$1:$2:$3") + " UTC" } : null;
}
async function serial(baudRate, fill) {
  const mine = turn, port = await navigator.serial.requestPort().catch(() => null); if (!port) return say();
  if (mine !== turn || tab !== "places") return;
  await port.open({ baudRate }); const reader = port.readable.getReader(); let over = false;
  const stop = () => { over = true; reader.cancel().catch(() => {}); }, timer = setTimeout(stop, 30000); stopDevice = stop; say("Waiting for the GPS receiver. It needs to see the sky…");
  try {
    const text = new TextDecoder(); let rest = "";
    while (!over) {
      const { done, value } = await reader.read(); if (done) break;
      const lines = (rest + text.decode(value, { stream: true })).split("\n"); rest = lines.pop().slice(-512);
      for (const line of lines) { const at = nmea(line); if (at) return fill(at); }
    }
    if (mine === turn && tab === "places") throw Error("The GPS receiver found no position in 30 seconds. Try outside, or another speed.");
  } finally { clearTimeout(timer); reader.releaseLock(); await port.close().catch(() => {}); if (stopDevice === stop) stopDevice = () => {}; }
}
function weather() {
  const c = card("Weather radio", "Write down what you heard. The hub gets no warnings by itself.");
  c.append(form("Write it down", [field("Station", "station", { need: true, most: 60, hint: "162.550 MHz" }), field("For which area", "area", { need: true, most: 80 }), field("What was said", "text", { wide: true, need: true, most: 250 }), field("Good until", "until", { most: 40 })], (v) => commit(() => {}, `Weather radio ${v.station}, ${v.area}: ${v.text}${v.until ? ` (until ${v.until})` : ""}`)), div("buttons", link("Post a notice for guests", "/notices"), link("Channels", root.dataset.guide + "radio")));
  if (!navigator.mediaDevices?.getUserMedia) return;
  const d = node("details"), audio = node("audio"), list = node("select"); audio.controls = true; list.dataset.free = ""; list.setAttribute("aria-label", "Audio input"); list.add(new Option("Choose the input", ""));
  const stop = () => { audio.srcObject?.getTracks().forEach((t) => t.stop()); audio.srcObject = null; }; stopDevice = stop;
  const hear = async (deviceId) => { stop(); const mine = turn, stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).catch(() => { throw Error("This browser may not listen to that input."); }); if (mine !== turn || !c.isConnected) { stream.getTracks().forEach((t) => t.stop()); return null; } return stream; };
  d.append(node("summary", "Listen to a receiver on this computer's audio input"), node("p", "Use headphones, or it may whistle. Nothing is recorded.", "fine"), list, div("quick",
    button("Find inputs", async () => { const s = await hear(""); s?.getTracks().forEach((t) => t.stop()); list.length = 1; for (const x of await navigator.mediaDevices.enumerateDevices()) if (x.kind === "audioinput" && x.deviceId) list.add(new Option(x.label || "Input " + list.length, x.deviceId)); }),
    button("Listen", async () => { if (!list.value) throw Error("Choose the input first."); const s = await hear(list.value); if (s) { audio.srcObject = s; await audio.play(); } }), button("Stop", stop)), audio);
  c.append(d);
}

// ---- On paper ----

const EMPTY_SHEET = [...$("sheet").childNodes].map((n) => n.cloneNode(true));
function sheet() {
  const s = $("sheet"); if (!state) return s.replaceChildren(...EMPTY_SHEET.map((n) => n.cloneNode(true)));
  const l = tab === "lists" && list ? listOf(list) : null;
  const table = (head, rows) => { const t = node("table"), h = node("tr"); for (const x of head) h.append(node("th", x)); t.append(h); for (const r of rows) { const tr = node("tr"); for (const x of r) tr.append(node("td", x)); t.append(tr); } return t; };
  if (l) {
    s.replaceChildren(node("h1", l.title), node("p", l.lead));
    for (const [part, name] of PARTS) {
      const steps = l.steps.filter((x) => x.part === part); if (!steps.length) continue;
      const t = table(["", "Step", "Who", "Done at"], steps.map((x) => {
        const time = x.within ? ` Within ${x.within}.` : x.after ? ` After ${x.after}.` : "";
        return [full && x.done ? "✓" : "☐", x.text + time + (full && x.note ? `\nNote: ${x.note}` : ""), full ? state.people.find((p) => p.id === x.who)?.name || "" : "", full && x.done ? when(x.done) : ""];
      }));
      t.className = "list-table"; s.append(node("h2", name), t);
    }
    return s.append(node("p", `Printed ${new Date().toLocaleString([], { dateStyle: "long", timeStyle: "short" })} from Life Raft. What officials tell you at the moment always comes first.`, "fine"));
  }
  s.replaceChildren(node("h1", "Our household, " + new Date().toLocaleString([], { dateStyle: "long", timeStyle: "short" })), node("p", state.now ? `${KINDS[state.now.kind]?.[0]}, since ${when(state.now.began)}` : "Nothing going on"));
  s.append(node("h2", "People"), table(["Name", "How", "Where", "Next check-in"], [...state.people.map((p) => [p.name, p.status || "Not checked in", p.where || "", p.next ? when(p.next) : ""]), ["", "", "", ""], ["", "", "", ""]]));
  if (state.places.length) s.append(node("h2", "Places"), table(["Name", "Position", "Note"], state.places.map((p) => [p.name, `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`, p.note || ""])));
  if (state.stock.length) s.append(node("h2", "What is left"), table(["", "Counted", "A day", "Lasts"], state.stock.map((i) => { const l = left(i); return [i.name, l.have === null ? "" : `${short(l.have)} ${i.unit}, ${when(i.at)}`, l.use ? short(l.use) : "", l.days === null ? "" : days(l.days)]; })));
  if (state.now) s.append(node("h2", "First steps"), (() => { const t = table(["Done", "Step"], (FIRST[state.now.kind] || FIRST.other).map(([k, text]) => [state.tasks[k] ? "✓" : "☐", text])); t.className = "steps-done"; return t; })());
}

function render() {
  if (!state) return;
  banner();
  const waiting = worries().length;
  $("tabs").replaceChildren(...Object.entries(PAGES).map(([k, [name]]) => {
    const b = button(name, () => (k !== tab || list) && go(k), ""); if (k === tab) b.setAttribute("aria-current", "page");
    if (k === "now" && waiting) { const n = node("b", waiting); n.setAttribute("aria-label", `${waiting} to look at`); b.append(" ", n); }
    return b;
  }));
  stopDevice(); stopDevice = () => {}; panel.replaceChildren(); PAGES[tab][1](); sheet();
  if (focusAt) { const n = focusable()[focusAt.at]; if (n?.tagName === focusAt.tag) n.focus({ preventScroll: true }); focusAt = null; }
}

if ($("report")) {
  $("report").hidden = false;
  $("report").onclick = () => download(`life-raft-report-${iso().slice(0, 10)}.txt`, [...root.querySelectorAll(".condition dt")].map((dt) => `${dt.textContent}: ${dt.nextElementSibling.className}`).join("\r\n"));
}
run(async () => {
  if (!globalThis.crypto?.subtle) throw Error("The notebook needs the secure address of the hub, which starts with https://.");
  await look();
});
})();
