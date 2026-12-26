// The password vault. Everything here happens in this browser: the hub only
// ever gets the sealed file.
"use strict";
const $ = (id) => document.getElementById(id), K = window.kdbxweb;
const root = $("vault"), LARGEST = 32 * 1024 * 1024;
let version = root.dataset.version, db = null, changed = false, editing = null, idle;

K.CryptoEngine.setArgon2Impl((password, salt, memory, iterations, length, parallelism, type, v) => {
  const kind = { 0: "argon2d", 2: "argon2id" }[type];
  if (!kind || v !== 19 || memory > 1 << 20 || iterations > 200 || parallelism > 16) throw Error("This vault uses settings that a phone can't handle.");
  return window.hashwasm[kind]({ password: new Uint8Array(password), salt: new Uint8Array(salt), memorySize: memory, iterations, parallelism, hashLength: length, outputType: "binary" });
});

const text = (v) => (v && v.getText ? v.getText() : v || "");
const make = (tag, props = {}, ...inside) => { const el = Object.assign(document.createElement(tag), props); el.append(...inside); return el; };
const say = (words, bad) => { const el = $("say"); el.textContent = words || ""; el.hidden = !words; el.classList.toggle("bad", !!bad); };

// One thing at a time, with a word about it.
async function busy(words, work) {
  if (root.inert) return;
  root.inert = true;
  say(words);
  try { say(await work()); }
  catch (e) { say(e.message || "That didn't work. Try again.", true); $("say").scrollIntoView({ block: "center" }); }
  finally { root.inert = false; }
}
const form = (id, words, work) => { const f = $(id); if (f) f.onsubmit = (e) => { e.preventDefault(); busy(words, () => work(f.elements, f)); }; };

// After three quiet minutes, and whenever the page is left, nothing stays open.
function lock() { db = null; location.replace("/vault"); }
const awake = () => { clearTimeout(idle); if (db) idle = setTimeout(lock, 180000); };
for (const kind of ["pointerdown", "keydown", "input"]) addEventListener(kind, awake);
addEventListener("pagehide", () => { db = null; $("entries").replaceChildren(); document.querySelectorAll("#vault form").forEach((f) => f.reset()); });
addEventListener("pageshow", (e) => { if (e.persisted) lock(); });
addEventListener("beforeunload", (e) => { if (changed && db) e.preventDefault(); });
$("lock").onclick = () => { if (!changed || confirm("Lock without saving the changes?")) { changed = false; lock(); } };

async function send(bytes) {
  if (bytes.byteLength > LARGEST) throw Error("The vault is limited to 32 MB. Take some files out.");
  const r = await fetch("/vault/file", { method: "POST", body: bytes, headers: { "content-type": "application/octet-stream", "x-key": root.dataset.key, "x-based-on": version } });
  if (r.ok && r.headers.get("x-version")) { version = r.headers.get("x-version"); return; }
  throw Error({ 409: "The vault was changed on another device in the meantime. Open this page again, then repeat your change.", 413: "The vault is limited to 32 MB. Take some files out.", 415: "That isn't a KeePass file.", 503: "The memory card can't read the vault at the moment, so nothing was changed. Restart the hub and try again.", 507: "The hub could not save it. Its memory card may be full." }[r.status] || "You are no longer signed in. Copy what you need, then sign in again.");
}
const phrase = (f) => { if (f.pass.value !== f.again.value) throw Error("The two passphrases are different."); if (f.pass.value.trim().length < 16) throw Error("Use at least 16 characters."); return K.ProtectedValue.fromString(f.pass.value); };

function begin(words) {
  $("closed").hidden = true;
  $("opened").hidden = $("lock").hidden = false;
  show(); awake();
  return words;
}
form("create", "Making the vault. This takes a few seconds.", async (f) => {
  db = K.Kdbx.create(new K.Credentials(phrase(f)), "Life Raft vault");
  db.setKdf(K.Consts.KdfId.Argon2id);
  const set = (name, n) => db.header.kdfParameters.set(name, K.VarDictionary.ValueType.UInt64, new K.Int64(n));
  set("M", 64 * 1024 * 1024); set("I", 3);
  await send(await db.save());
  return begin("The vault is ready. Add your first login.");
});
form("open", "Unlocking. This takes a few seconds.", async (f, el) => {
  const pass = K.ProtectedValue.fromString(f.pass.value);
  el.reset();
  const r = await fetch("/vault/file");
  if (!r.ok || !r.headers.get("x-version")) throw Error("You are no longer signed in. Sign in again.");
  version = r.headers.get("x-version");
  const bytes = await r.arrayBuffer();
  try { db = await K.Kdbx.load(bytes, new K.Credentials(pass)); }
  catch (e) { throw Error(e.code === "InvalidKey" ? "That passphrase doesn't open the vault." : e.message || "The vault could not be opened."); }
  return begin();
});
form("bring", "Sending the file.", async (f) => {
  if (version && !confirm("Replace the vault on the hub with this file?")) return;
  await send(await f.file.files[0].arrayBuffer());
  location.replace("/vault");
});

// Every entry except the ones in the bin.
function entries(group = db.getDefaultGroup(), path = []) {
  if (db.meta.recycleBinEnabled && group.uuid.equals(db.meta.recycleBinUuid)) return [];
  return [...group.entries.map((e) => ({ e, path: path.join(" / ") })), ...group.groups.flatMap((g) => entries(g, [...path, g.name]))];
}
const field = (e, name) => text(e.fields.get(name));

function saveFile(bytes, name) {
  const a = make("a", { href: URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// One-time codes, as in RFC 6238, by the clock of this device.
function otp(entry) {
  const raw = field(entry, "otp") || field(entry, "TimeOtp-Secret-Base32");
  if (!raw) return null;
  try {
    const url = raw.startsWith("otpauth://") ? new URL(raw).searchParams : new URLSearchParams({ secret: raw });
    let bits = "";
    for (const c of url.get("secret").toUpperCase().replace(/[\s=-]/g, "")) {
      const n = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
      if (n < 0) return null;
      bits += n.toString(2).padStart(5, "0");
    }
    const key = Uint8Array.from(bits.match(/.{8}/g) || [], (b) => parseInt(b, 2));
    const hash = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" }[(url.get("algorithm") || "SHA1").toUpperCase()];
    return key.length && hash ? { key, hash, digits: Number(url.get("digits")) || 6, period: Number(url.get("period")) || 30 } : null;
  } catch { return null; }
}
async function code({ key, hash, digits, period }, now = Date.now()) {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(now / 1000 / period)));
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash }, false, ["sign"]);
  const mac = new DataView(await crypto.subtle.sign("HMAC", k, counter));
  const n = mac.getUint32(mac.getUint8(mac.byteLength - 1) & 15) & 0x7fffffff;
  return String(n % 10 ** digits).padStart(digits, "0");
}

function show() {
  const wanted = $("find").value.toLowerCase();
  const all = entries().sort((a, b) => field(a.e, "Title").localeCompare(field(b.e, "Title")));
  const found = all.filter(({ e }) => ["Title", "UserName", "URL", "Notes"].some((n) => field(e, n).toLowerCase().includes(wanted)) || [...e.binaries.keys()].some((n) => n.toLowerCase().includes(wanted)));
  $("entries").replaceChildren(...found.map(row));
  if (!found.length) $("entries").append(make("li", {}, all.length ? "Nothing matches." : "The vault is empty."));
  $("save").hidden = !changed;
}
function row({ e, path }) {
  const secret = make("p", { className: "secret", hidden: true }), buttons = make("div", { className: "buttons small" });
  const button = (name, work) => { const b = make("button", { textContent: name, className: "quiet", type: "button", onclick: () => work(b) }); buttons.append(b); };
  const reveal = (value, seconds = 30) => { secret.textContent = value; secret.hidden = false; clearTimeout(secret.timer); secret.timer = setTimeout(() => { secret.textContent = ""; secret.hidden = true; }, seconds * 1000); };
  if (field(e, "Password")) {
    button("Show password", () => (secret.hidden ? reveal(field(e, "Password")) : (secret.hidden = true)));
    button("Copy password", async (b) => { await navigator.clipboard.writeText(field(e, "Password")); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy password"), 2000); });
  }
  const once = otp(e);
  if (once) button("One-time code", async () => { const left = once.period - (Date.now() / 1000) % once.period; reveal(`${await code(once)}, good for ${Math.ceil(left)} s`, left); });
  for (const [name, bin] of e.binaries) button(`Save ${name}`, () => { const b = bin.value ?? bin; saveFile(b.getBinary ? b.getBinary() : b, name); });
  button("Change", () => edit(e));
  button("Remove", () => { if (confirm(`Remove ${field(e, "Title")}?`)) { db.remove(e); changed = true; show(); } });
  const about = [field(e, "UserName"), field(e, "URL"), path].filter(Boolean).join(", ");
  const notes = field(e, "Notes");
  return make("li", {}, make("b", { textContent: field(e, "Title") || "Without a name" }), make("small", { textContent: about }), ...(notes ? [make("p", { className: "notes", textContent: notes })] : []), secret, buttons);
}
$("find").oninput = show;

const only = (id) => { for (const other of ["edit", "bitwarden", "choose", "phrase"]) $(other).hidden = other !== id; if (id) { $(id).scrollIntoView({ block: "nearest" }); $(id).querySelector("input").focus(); } };
document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => { b.form.reset(); only(null); }));
$("import").onclick = () => only("bitwarden");
$("rekey").onclick = () => only("phrase");
$("new").onclick = () => edit(null);
$("attach").onclick = () => $("files").click();

const NAMES = { title: "Title", user: "UserName", password: "Password", url: "URL", notes: "Notes", otp: "otp" };
function edit(e) {
  editing = e;
  const f = $("edit").elements;
  $("edit").reset();
  if (e) for (const [name, key] of Object.entries(NAMES)) f[name].value = field(e, key);
  only("edit");
}
const HIDDEN = ["Password", "otp"];
function put(e, values) {
  for (const [name, key] of Object.entries(NAMES)) {
    const value = (values[name] || "").trim();
    if (value === field(e, key)) continue;
    if (!value && key === "otp") e.fields.delete(key);
    else e.fields.set(key, HIDDEN.includes(key) ? K.ProtectedValue.fromString(value) : value);
  }
  e.times.update();
  changed = true;
}
form("edit", "", async (f, el) => {
  if (editing) editing.pushHistory();
  put(editing || db.createEntry(db.getDefaultGroup()), Object.fromEntries(Object.keys(NAMES).map((n) => [n, f[n].value])));
  el.reset(); only(null); show();
});
document.querySelector("[data-suggest]").onclick = () => {
  const letters = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", out = [];
  while (out.length < 20) for (const n of crypto.getRandomValues(new Uint8Array(32))) if (n < letters.length * 4 && out.length < 20) out.push(letters[n % letters.length]);
  $("edit").elements.password.value = out.join("").replace(/.{5}(?=.)/g, "$&-");
};
$("files").onchange = () => busy("Adding the files.", async () => {
  for (const file of $("files").files) {
    const e = db.createEntry(db.getDefaultGroup());
    e.fields.set("Title", file.name);
    e.binaries.set(file.name, await db.createBinary(await file.arrayBuffer()));
    changed = true;
  }
  $("files").value = "";
  show();
  return "Added. Save the vault to keep them.";
});
form("phrase", "", async (f, el) => {
  await db.credentials.setPassword(phrase(f));
  db.meta.keyChanged = new Date();
  changed = true; el.reset(); only(null); show();
  return "The new passphrase counts as soon as you save the vault.";
});

$("save").querySelector("button").onclick = () => busy("Sealing and checking the vault. This takes a few seconds.", async () => {
  const bytes = await db.save();
  // Never replaces a good vault with one that can't be opened again.
  const again = await K.Kdbx.load(bytes, db.credentials), before = db;
  db = again;
  const same = entries().length;
  db = before;
  if (same !== entries().length) throw Error("The sealed vault could not be read back, so nothing was saved.");
  await send(bytes);
  changed = false; show();
  return "Saved on the hub.";
});

// A password-protected export from Bitwarden or Vaultwarden.
async function readExport(file, password) {
  const x = JSON.parse(await file.text()), utf = (s) => new TextEncoder().encode(s), raw = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), C = crypto.subtle;
  if (x.passwordProtected !== true || typeof x.data !== "string") throw Error();
  const salt = utf(x.salt), rounds = x.kdfIterations;
  let key;
  if (x.kdfType === 0 && rounds >= 5000 && rounds <= 5000000) {
    key = await C.deriveBits({ name: "PBKDF2", iterations: rounds, salt, hash: "SHA-256" }, await C.importKey("raw", utf(password), "PBKDF2", false, ["deriveBits"]), 256);
  } else if (x.kdfType === 1 && x.kdfMemory <= 1024 && x.kdfParallelism <= 16 && rounds <= 20) {
    key = await window.hashwasm.argon2id({ password: utf(password), salt: new Uint8Array(await C.digest("SHA-256", salt)), memorySize: x.kdfMemory * 1024, iterations: rounds, parallelism: x.kdfParallelism, hashLength: 32, outputType: "binary" });
  } else throw Error();
  const hmac = { name: "HMAC", hash: "SHA-256" }, base = await C.importKey("raw", key, hmac, false, ["sign"]);
  const expand = (label) => C.sign("HMAC", base, utf(label + "\x01"));
  const mac = await C.importKey("raw", await expand("mac"), hmac, false, ["verify"]), enc = await C.importKey("raw", await expand("enc"), "AES-CBC", false, ["decrypt"]);
  const open = async (sealed) => {
    const [iv, data, tag] = sealed.slice(2).split("|").map(raw);
    if (!sealed.startsWith("2.") || !(await C.verify("HMAC", mac, tag, await new Blob([iv, data]).arrayBuffer()))) throw Error();
    return new TextDecoder().decode(await C.decrypt({ name: "AES-CBC", iv }, enc, data));
  };
  await open(x.encKeyValidation_DO_NOT_EDIT);
  return JSON.parse(await open(x.data)).items.filter((i) => i.type === 1 && i.login && !i.deletedDate).map((i) => ({ title: i.name || "Login", user: i.login.username || "", password: i.login.password || "", url: i.login.uris?.[0]?.uri || "", otp: i.login.totp || "", notes: i.notes || "" }));
}
let offered = [];
form("bitwarden", "Opening the export here in your browser.", async (f, el) => {
  try { offered = await readExport(f.file.files[0], f.pass.value); }
  catch { throw Error("That didn't open. Check the password, and export as JSON with a password of its own."); }
  el.reset(); only("choose");
  $("choose").querySelector("ul").replaceChildren(...offered.map((x, i) => make("li", {}, make("label", { className: "pick" }, make("input", { type: "checkbox", value: i }), `${x.title}${x.user ? `, ${x.user}` : ""}`))));
  return `${offered.length} logins found. Choose the ones you would need without internet.`;
});
$("choose").elements.find.oninput = (e) => $("choose").querySelectorAll("li").forEach((li) => (li.hidden = !li.textContent.toLowerCase().includes(e.target.value.toLowerCase())));
form("choose", "", async (_, el) => {
  const ticked = [...el.querySelectorAll("input:checked")].map((b) => offered[b.value]);
  for (const x of ticked) put(db.createEntry(db.getDefaultGroup()), x);
  offered = []; el.querySelector("ul").replaceChildren(); el.reset(); only(null); show();
  return ticked.length ? `${ticked.length} added. Save the vault to keep them.` : "";
});
