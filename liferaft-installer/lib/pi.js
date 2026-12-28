'use strict';
/*
 * A Life Raft on a Raspberry Pi, through its own dashboard, from a PC in its private Wi-Fi. This file does nothing that the owner
 * couldn't do on the dashboard: no SSH, no back door. The hub itself decides if an update is genuine.
 * Works with the pages of 2.0.0-beta.1 to beta.5. A page that looks different stops the work, it is never guessed at.
 */
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), https = require('node:https'), tls = require('node:tls'), crypto = require('node:crypto');
const { Plain, sha } = require('./tools');
const ADDRESS = '192.168.51.1', MB = 1048576, LARGEST = 1500 * MB;
const SAID = { form: 'The page was too old.', wrong: 'That password is not right.', battery: 'The battery of your Life Raft is too low. Charge it to at least 20 percent, or plug it in.', 'no-updates': 'This Life Raft cannot take updates, because it was not started from a Life Raft card.', 'not-an-update': 'This file is not a Life Raft update.', signature: 'This update was not made for your Life Raft, so it did not take it.', damaged: 'The update file is damaged.', 'other-base': 'This update is for another kind of card.', same: 'That version is running already.', save: 'Your Life Raft could not save it. Its memory card may be full.', upload: 'The file did not arrive in one piece.', 'too-large': 'The file is too large.', 'not-a-backup': 'This file is not a Life Raft backup.', closed: 'That password does not open the backup. Use the dashboard password from the day it was made.', silent: 'Your Life Raft is busy. Try again in a minute.', power: 'Your Life Raft could not do that. Try again in a minute.' };
const words = (t) => t.replace(/<[^>]+>/g, '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/* Opens a backup file, to be sure that it can be opened. The contents are wiped again. */
function unpack(file, password) {
  const i = file.indexOf(10);
  let head; try { head = JSON.parse(file.subarray(0, i)); } catch { head = {}; }
  if (i < 1 || i > 4096 || head.what !== 'Life Raft backup 1' || !/^[0-9a-f]{32}$/i.test(head.salt) || !/^[0-9a-f]{24}$/i.test(head.nonce)) throw new Plain(SAID['not-a-backup']);
  const key = crypto.scryptSync(password, Buffer.from(head.salt, 'hex'), 32, { N: 131072, r: 8, p: 1, maxmem: 256 * MB });
  let plain;
  try { const d = crypto.createDecipheriv('chacha20-poly1305', key, Buffer.from(head.nonce, 'hex'), { authTagLength: 16 }); d.setAAD(file.subarray(0, i)); d.setAuthTag(file.subarray(-16)); plain = Buffer.concat([d.update(file.subarray(i + 1, -16)), d.final()]); }
  catch { throw new Plain(SAID.closed); } finally { key.fill(0); }
  try {
    const parts = []; let version = null;
    for (let j = 0; j < plain.length;) { const end = plain.indexOf(10, j), { name, bytes } = JSON.parse(plain.subarray(j, end)); if (end < j || !Number.isSafeInteger(bytes) || bytes < 0 || end + 1 + bytes > plain.length) throw 0; if (name === 'about.json') version = JSON.parse(plain.subarray(end + 1, end + 1 + bytes)).version; parts.push(name); j = end + 1 + bytes; }
    for (const n of ['about.json', 'hub.json', 'device.json']) if (!parts.includes(n)) throw 0;
    return { version, vault: parts.includes('vault.kdbx') };
  } catch { throw new Plain('This backup is not complete.', 'Make a new one.'); } finally { plain.fill(0); }
}
/* The first lines of an update file say what it is. The hub checks the signature, because only it knows the right key. */
function readUpdate(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  try {
    const stat = fs.fstatSync(fd), size = stat.size;
    if (!stat.isFile()) throw new Plain(SAID['not-an-update']);
    if (size > LARGEST) throw new Plain(SAID['too-large']);
    const head = Buffer.alloc(131072), n = fs.readSync(fd, head, 0, head.length, 0), a = head.subarray(0, n).indexOf(10), b = head.subarray(0, n).indexOf(10, a + 1);
    let m; try { m = JSON.parse(head.subarray(0, a)); } catch { m = {}; }
    if (a < 1 || b < 0 || !m || m.what !== 'Life Raft update 1' || typeof m.version !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/.test(m.version) || !/^[0-9a-f]{128}$/i.test(head.subarray(a + 1, b).toString())) throw new Plain(SAID['not-an-update'], 'The name of an update ends in .liferaft.');
    const damaged = () => new Plain(SAID.damaged, 'Copy it again from where you got it.');
    if (!Number.isSafeInteger(m.bytes) || m.bytes < 1 || m.bytes !== size - b - 1 || typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) throw damaged();
    const h = crypto.createHash('sha256'), chunk = Buffer.alloc(MB); let at = b + 1;
    while (at < size) {
      const k = fs.readSync(fd, chunk, 0, Math.min(chunk.length, size - at), at);
      if (k === 0) throw damaged(); // The checked source may have been truncated; never spin at EOF.
      h.update(chunk.subarray(0, k)); at += k;
    }
    if (fs.readSync(fd, chunk, 0, 1, size) !== 0 || h.digest('hex') !== m.sha256) throw damaged();
    return { version: m.version, base: String(m.base), news: String(m.news || '').split('\n').filter(Boolean).slice(0, 20), bytes: size };
  } finally { fs.closeSync(fd); }
}
function readHub(html) {
  const key = /name="key"\s+value="([^"]+)"/.exec(html)?.[1];
  if (/hub management service isn(?:'|&#x27;|&#39;)t answering/.test(html)) throw new Plain('Your Life Raft is still starting.', 'Wait a minute and try again.');
  const running = /Running update <b>([^<]+)<\/b>/.exec(html)?.[1], base = /Running base card version <b>([^<]+)<\/b>/.exec(html)?.[1], alone = /Running Life Raft ([0-9A-Za-z.+-]+)\. Signed/.exec(html)?.[1];
  const list = /<dl class="facts">([\s\S]*?)<\/dl>/.exec(html);
  if (!key || !list || !(running || base || alone)) throw new Plain('This version of Life Raft is not known to the installer.', 'Use the Hub page of the dashboard instead.');
  return { key, version: words(running || base || alone), updated: !!running, trial: /health trial in progress/.test(html), waiting: words(/Version <b>([^<]+)<\/b> will activate on the next restart/.exec(html)?.[1] || '') || null,
    failed: words(/Automatic rollback:<\/b> Version ([0-9A-Za-z.+-]+) failed/.exec(html)?.[1] || '') || null, asleep: /booted the base image instead of version ([0-9A-Za-z.+-]+)\. Restart/.exec(html)?.[1] || null, power: null, takes: !alone,
    condition: [...list[1].matchAll(/<dt>([\s\S]*?)<\/dt><dd class="([^"]*)">([\s\S]*?)<\/dd>/g)].map((m) => ({ what: words(m[1]), level: m[2], text: words(m[3]) })) };
}

/* From beta.5 the hub says the same in a form for programs. Older ones send this address back to the start page. */
function readStatus(text) {
  let s; try { s = JSON.parse(text); } catch { return null; }
  if (s.format !== 1 || s.product !== 'life-raft-pi') return null;
  if (!s.there) throw new Plain('Your Life Raft is still starting.', 'Wait a minute and try again.');
  const u = s.updates, short = (v) => (typeof v === 'string' && /^[0-9A-Za-z.+-]{1,40}$/.test(v) ? v : null);
  if (!short(s.version) || typeof s.key !== 'string' || !Array.isArray(s.checks)) throw new Plain('This version of Life Raft is not known to the installer.', 'Use the Hub page of the dashboard instead.');
  return { key: s.key, version: (u && short(u.running)) || s.version, updated: !!(u && u.running), trial: !!(u && u.on_trial), waiting: u ? short(u.waiting) : null, failed: u ? short(u.failed) : null, asleep: u ? short(u.asleep) : null, power: typeof s.enough_power === 'boolean' ? s.enough_power : null, takes: !!u,
    condition: s.checks.slice(0, 40).map((c) => ({ what: String(c.what), level: String(c.level), text: String(c.text) })) };
}

function pi({ backups, incoming, connect = {}, pause = 5000, patience = 600000 }) {
  let ca = null, cookie = '', password = null;
  const pinFile = path.join(backups, 'hub-certificate.pem'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function send(where, { method = 'GET', body = null, headers = {}, stream = null, length = 0, limit = 45000, onPercent } = {}) {
    const secure = !connect.plainOnly, mod = secure ? https : http;
    return new Promise((resolve, reject) => {
      const r = mod.request({ host: connect.host || ADDRESS, port: connect.secure || 443, path: where, method, agent: false, ...(secure ? { ca, servername: '', checkServerIdentity: (_, c) => tls.checkServerIdentity(ADDRESS, c) } : {}),
        headers: { Host: connect.name || ADDRESS, Connection: 'close', ...(cookie ? { Cookie: cookie } : {}), ...(method === 'POST' ? { Origin: `${secure ? 'https' : 'http'}://${connect.name || ADDRESS}` } : {}), ...(body ? { 'Content-Length': body.length } : length ? { 'Content-Length': length } : {}), ...headers } }, (a) => {
        const all = []; let n = 0; a.on('data', (c) => { n += c.length; if (n > 64 * MB) a.destroy(new Error('large')); else all.push(c); }); a.on('error', reject); a.on('end', () => resolve({ status: a.statusCode, to: a.headers.location || '', headers: a.headers, body: Buffer.concat(all) }));
      });
      r.setTimeout(limit, () => r.destroy(new Error('slow'))); r.on('error', reject);
      if (stream) { let sent = 0; stream((c) => { sent += c.length; onPercent && onPercent(Math.floor(sent * 100 / length)); return r.write(c) ? null : new Promise((ok) => { r.once('drain', ok); r.once('close', ok); }); }).then(() => r.end(), (e) => r.destroy(e)); } else r.end(body);
    });
  }
  const form = (where, fields, o) => { const body = Buffer.from(new URLSearchParams(fields).toString()); return send(where, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, ...o }); };
  /* A file goes out piece by piece, because an update can be large. */
  function upload(where, fields, file, name, onPercent) {
    const b = 'liferaft' + crypto.randomBytes(18).toString('hex'), head = Buffer.from(Object.entries(fields).map(([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('') + `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), tail = Buffer.from(`\r\n--${b}--\r\n`);
    return send(where, { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=' + b }, length: head.length + fs.statSync(file).size + tail.length, limit: 600000, onPercent, stream: async (put) => { await put(head); for await (const c of fs.createReadStream(file, { highWaterMark: 262144 })) await put(c); await put(tail); } });
  }
  const problem = (a, title) => { const code = /[?&]problem=([\w-]+)/.exec(a.to)?.[1]; return new Plain(title, code ? SAID[code] || 'The dashboard shows more on its Hub page.' : a.to.startsWith('/again') ? 'It asked for the password again. Start over.' : 'It gave an answer that the installer does not know. Look at the Hub page of the dashboard.'); };
  const away = () => new Plain('No Life Raft was found.', 'Connect this PC to the private Wi-Fi of your Life Raft, not to the guest Wi-Fi. If it has just started, wait two minutes.');

  async function find() {
    if (connect.plainOnly) { await send('/signin').catch(() => { throw away(); }); return { first: false }; }
    const pem = await new Promise((resolve, reject) => { const r = http.get({ host: connect.host || ADDRESS, port: connect.plain || 80, path: '/life-raft-hub.crt', headers: { Host: ADDRESS }, agent: false, timeout: 6000 }, (a) => { const all = []; a.on('data', (c) => { if (all.length < 50) all.push(c); }); a.on('error', reject); a.on('end', () => { try { if (a.statusCode !== 200) throw 0; resolve(new crypto.X509Certificate(Buffer.concat(all)).toString()); } catch { reject(new Error('no')); } }); }); r.on('timeout', () => r.destroy(new Error('slow'))); r.on('error', reject); }).catch(() => { throw away(); });
    let known = null; try { known = fs.readFileSync(pinFile, 'utf8'); } catch { /* the first time */ }
    ca = pem; await send('/signin').catch(() => { throw away(); });
    return { first: !known, other: !!known && known !== pem, fingerprint: new crypto.X509Certificate(pem).fingerprint256.slice(0, 23) };
  }
  const keepCertificate = () => { if (ca) { fs.mkdirSync(backups, { recursive: true }); fs.writeFileSync(pinFile, ca); } };
  async function signIn(typed) {
    if (typeof typed !== 'string' || !typed || typed.length > 256) throw new Plain('Type the dashboard password first.');
    cookie = '';
    const a = await form('/signin', { password: typed }).catch(() => { throw away(); });
    cookie = (a.headers['set-cookie'] || []).find((c) => c.startsWith('__Host-liferaft='))?.split(';')[0] || '';
    if (!cookie) { const s = /Wait (\d+) seconds/.exec(a.body.toString())?.[1]; throw new Plain(s ? 'Too many tries.' : 'That password is not right.', s ? `Wait ${s} seconds and try again.` : 'Use the password of the dashboard, not of the Wi-Fi.'); }
    const h = await send('/hub');
    if (h.to.startsWith('/settings')) throw new Plain('That was a one-time code.', 'Open the dashboard with the same code, choose your own password there, and come back.');
    if (h.status !== 200) throw problem(h, 'The Hub page did not open.');
    password = typed; return look(h);
  }
  /* The state of the hub: the form for programs when it has one, otherwise its Hub page. */
  async function look(page) { const s = await send('/hub/status'); return (s.status === 200 && readStatus(s.body.toString())) || readHub((page || await send('/hub')).body.toString()); }
  const again = () => { if (!password) throw new Plain('Sign in first.'); return signIn(password); };
  const forget = () => { cookie = ''; password = null; };

  /* ---- Backups: one encrypted file each. The password isn't written down anywhere. ---- */
  function list() { let n = []; try { n = fs.readdirSync(backups); } catch { /* none yet */ } return n.filter((x) => /^hub-[\w-]+$/.test(x)).map((x) => { try { const r = JSON.parse(fs.readFileSync(path.join(backups, x, 'record.json'), 'utf8')); return { name: x, ...r }; } catch { return null; } }).filter(Boolean).sort((a, b) => b.created.localeCompare(a.created)); }
  async function save(step) {
    const hub = await again();
    step('Saving the settings of your Life Raft...');
    const a = await form('/hub/backup', { key: hub.key, password }, { limit: 120000 });
    if (a.status !== 200 || a.headers['content-type'] !== 'application/octet-stream') throw problem(a, 'Your Life Raft did not make a backup.');
    step('Verifying your backup...');
    const what = unpack(a.body, password);
    fs.mkdirSync(backups, { recursive: true });
    const folder = fs.mkdtempSync(path.join(backups, 'hub-')), r = { created: new Date().toISOString(), version: what.version, vault: what.vault, bytes: a.body.length, sha256: sha(a.body) };
    fs.writeFileSync(path.join(folder, 'life-raft.backup'), a.body, { flag: 'wx' });
    if (sha(fs.readFileSync(path.join(folder, 'life-raft.backup'))) !== r.sha256) throw new Plain('The backup was not saved correctly on this PC.');
    fs.writeFileSync(path.join(folder, 'record.json'), JSON.stringify(r, null, 2), { flag: 'wx' });
    return { name: path.basename(folder), ...r };
  }
  function saved(name, typed) {
    const r = list().find((x) => x.name === name); if (!r) throw new Plain('This backup was not found.');
    const file = path.join(backups, name, 'life-raft.backup'), data = fs.readFileSync(file);
    if (sha(data) !== r.sha256) throw new Plain('This backup is damaged.', 'Its checksum does not match. The installer does not use it.');
    unpack(data, typed); return { ...r, file };
  }
  async function back(step, good) {
    step('Waiting for your Life Raft to come back...');
    const end = Date.now() + patience; let last = null;
    while (Date.now() < end) { await wait(pause); try { const h = await good(); if (h) return h; } catch (e) { last = e; if (e instanceof Plain && e.final) throw e; } }
    throw new Plain('Your Life Raft has not come back yet.', 'Look if this PC is still in its private Wi-Fi. Windows may have gone to another one. Then choose "Check device health".', last && last.message);
  }
  /* Said before anything is sent. The hub checks it again. */
  const ready = (h) => { if (!h.takes) throw new Plain(SAID['no-updates']); if (h.power === false) throw new Plain(SAID.battery, 'Nothing was changed.'); return h; };
  async function update(file, step) {
    const u = readUpdate(file), before = ready(await again());
    if (before.waiting && before.waiting !== u.version) throw new Plain(`Version ${before.waiting} is waiting already.`, 'Restart your Life Raft first, then come back.');
    if (before.version === u.version) throw new Plain(SAID.same);
    if (before.waiting !== u.version) {
      step('Sending the update...');
      const a = await upload('/hub/update', { key: before.key }, file, 'update.liferaft', (n) => step(null, n));
      if (a.to !== '/hub?done=update') throw problem(a, 'Your Life Raft did not take the update.');
    }
    step('Checking that it was taken...');
    const now = await look(); if (now.waiting !== u.version) throw new Plain('The update is not waiting on your Life Raft.', 'Nothing was restarted.');
    step('Restarting your Life Raft...');
    const p = await form('/hub/power', { key: now.key, to: 'restart' }); if (p.status !== 200) throw problem(p, 'Your Life Raft did not restart.');
    const h = await back(step, async () => {
      const x = await again();
      if (x.failed === u.version) throw Object.assign(new Plain(`Version ${u.version} did not pass its own check.`, `Your Life Raft went back to ${x.version} by itself. Your settings are unchanged.`), { final: true });
      if (x.asleep === u.version) throw Object.assign(new Plain(`Version ${u.version} did not start.`, `Your Life Raft had several interrupted starts and runs ${x.version} now. Your settings are unchanged. Restart it on the Hub page of the dashboard to try again.`), { final: true });
      if (x.version !== u.version) return null;
      if (x.trial) { step('Your Life Raft is testing the new version...'); return null; }
      return x;
    });
    return { from: before.version, version: h.version, condition: h.condition };
  }
  async function restore(name, typed, step) {
    const b = saved(name, typed), hub = await again();
    step('Putting your settings back...');
    const a = await upload('/hub/restore', { key: hub.key, password: typed }, b.file, 'life-raft.backup', (n) => step(null, n));
    if (a.status !== 200) throw problem(a, 'Your Life Raft did not take the backup.');
    password = typed;                                        /* the backup brings its own password */
    const h = await back(step, again); return { version: h.version, condition: h.condition };
  }

  /* What the pages may ask for */
  const file = path.join(incoming, 'update.liferaft');
  function receive(stream) {
    fs.mkdirSync(incoming, { recursive: true }); const out = fs.createWriteStream(file); let n = 0;
    return new Promise((ok, no) => { stream.on('data', (c) => { n += c.length; if (n > LARGEST) { stream.destroy(); no(new Plain(SAID['too-large'])); } }); stream.on('error', no); out.on('error', () => no(new Plain('This PC has no space for the file.'))); out.on('finish', ok); stream.pipe(out); }).then(() => readUpdate(file));
  }
  const listed = (r) => ({ name: r.name, created: r.created, version: r.version, vault: r.vault, kb: Math.ceil(r.bytes / 1024) });
  const actions = ({ run, plan, take }) => ({
    'pi-find': () => run('pi-find', async (step) => { step('Finding your Life Raft...'); return find(); }),
    'pi-signin': (b) => run('pi-signin', async (step) => { step('Signing in...'); const h = await signIn(b.password); keepCertificate(); delete h.key; return h; }),
    'pi-forget': () => { forget(); return {}; },
    'pi-backup': () => run('pi-backup', async (step) => { step('Signing in...'); return listed(await save(step)); }),
    'pi-backups': () => ({ backups: list().map(listed) }),
    'pi-plan-update': () => run('pi-plan', async (step) => { step('Checking the update file...'); const u = readUpdate(file); step('Signing in...'); const h = ready(await again()); const c = await save(step); return { ...u, from: h.version, copy: listed(c), plan: plan({ what: 'pi-update' }) }; }),
    'pi-update': (b) => { take(b, 'pi-update'); return run('pi-update', (step) => update(file, step)); },
    'pi-plan-restore': (b) => run('pi-plan', async (step) => { step('Opening the backup...'); const r = saved(b.name, b.password); step('Signing in...'); const c = await save(step); return { chosen: listed(r), copy: listed(c), plan: plan({ what: 'pi-restore', name: b.name, password: b.password }) }; }),
    'pi-restore': (b) => { const p = take(b, 'pi-restore'); return run('pi-restore', (step) => restore(p.name, p.password, step)); }
  });
  return { find, signIn, save, list, update, restore, forget, receive, actions, readUpdate };
}
module.exports = { pi, unpack, readUpdate, readHub, readStatus };
