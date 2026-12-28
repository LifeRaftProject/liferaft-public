'use strict';
/* The installer's local server. Only this PC can reach it, and only the page that was opened with its key can ask it to do something. */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Plain, PORT } = require('./lib/tools');
const cards = require('./cards');
const BRAND = path.join(__dirname, '..', 'liferaft-shared', 'brand', 'kit-v1', 'LifeRaft-Brand');
const FILES = { '/': ['web/index.html', 'text/html; charset=utf-8'], '/app.js': ['web/app.js', 'text/javascript; charset=utf-8'], '/pi.js': ['web/pi.js', 'text/javascript; charset=utf-8'], '/card.js': ['web/card.js', 'text/javascript; charset=utf-8'], '/style.css': ['web/style.css', 'text/css; charset=utf-8'] };
const PICTURES = { '/logo.png': ['web/logo-small.png', 'image/png'], '/favicon.ico': ['web/favicon.ico', 'image/x-icon'] };

/* deps: { tools, mini, pack, packError, pi } so that tests can use a pretend board */
const VERSION = fs.readFileSync(path.join(__dirname, 'VERSION'), 'utf8').trim();
function server({ tools, mini, pack = null, packError = null, pi = null, memory = null, key = crypto.randomBytes(24).toString('base64url') }) {
  const assets = new Map();
  for (const [u, [f, t]] of Object.entries(FILES)) assets.set(u, [t, fs.readFileSync(path.join(__dirname, f))]);
  assets.set('/setup-config.js', ['text/javascript; charset=utf-8', fs.readFileSync(path.join(__dirname, '../liferaft-shared/js/setup-config.js'))]);
  for (const [u, [f, t]] of Object.entries(PICTURES)) assets.set(u, [t, fs.readFileSync(path.join(BRAND, f))]);
  const devices = new Map();       /* boards that were looked at, by a number the page gets */
  const plans = new Map();         /* what may be written, once, after the person said yes */
  let job = null, first = null;

  /* One piece of work at a time. The page asks how far it is. */
  function run(kind, work) {
    if (job && job.state === 'working') throw new Plain('The installer is still busy.', 'Wait until the current step has ended.');
    const j = job = { id: crypto.randomUUID(), kind, state: 'working', steps: [], result: null, error: null };
    const step = (text, percent, note) => {
      const last = j.steps.at(-1);
      if (text) { if (last) { last.done = true; last.percent = null; } j.steps.push({ text, percent: null, done: false, note: null }); }
      else if (note) last.note = note;
      else if (typeof percent === 'number') last.percent = Math.max(last.percent || 0, percent);
    };
    Promise.resolve().then(() => work(step)).then((r) => { if (j.steps.length) Object.assign(j.steps.at(-1), { done: true, percent: null }); j.result = r; j.state = 'done'; }, (e) => { j.error = { ...shown(e), step: j.steps.at(-1)?.text || null, board: e && e.board || null }; j.state = 'failed'; });
    return { job: j.id };
  }
  const shown = (e) => e instanceof Plain ? { title: e.message, help: e.help, details: e.details } : { title: 'Something unexpected happened.', help: 'Nothing more is done. Unplug the device, plug it in again and start over.', details: String(e && e.code || e && e.name || 'error') };
  const device = (b) => { const d = devices.get(b.device); if (!d) throw new Plain('Look for the device again first.'); return d; };
  const plan = (o) => { const id = crypto.randomUUID(); plans.clear(); plans.set(id, o); return id; };
  const take = (b, what) => { const p = plans.get(b.plan); plans.clear(); if (!p || p.what !== what || b.yes !== true) throw new Plain('This step was not confirmed.', 'Nothing was written.'); return p; };
  const facts = (d, id) => ({ device: id, port: d.port, usb_name: d.name, usb: d.usb, chip: d.chip, revision: d.revision, flash_mb: d.bytes ? d.bytes / 1048576 : null, psram_mb: d.psram ? d.psram / 1048576 : null, features: [/Wi-Fi/i.test(d.features) && 'Wi-Fi', /\bBT\b|Bluetooth/i.test(d.features) && 'Bluetooth', /Dual Core/i.test(d.features) && 'two processor cores'].filter(Boolean).join(', '), boards: d.boards, problem: d.problem, running: d.running, existing: d.existing });
  const listed = (r) => ({ name: r.name, created: r.created, mb: r.bytes / 1048576, was: r.was, family: r.family, known: !!r.device, restored: r.restored || null });

  const actions = {
    about: () => ({ installer: VERSION, version: pack && pack.version, channel: pack && pack.channel, problem: packError, unfinished: !!(mini && mini.unfinished()), pi: !!pi,
      boards: pack ? pack.boards.map((b) => ({ id: b.id, name: b.name, short: b.short, card: b.card, tested: b.tested })) : [] }),
    ports: async () => ({ ports: await tools.ports() }),
    job: (b) => { if (!job || job.id !== b.job) throw new Plain('This step is no longer known.', 'Start again from the first page.'); return job; },
    look: (b) => { if (!PORT.test(b.port) && !b.port?.startsWith?.('test:')) throw new Plain('Choose a device first.'); return run('look', async (step) => { step('Finding your device...'); const d = await mini.look(b.port, step), id = crypto.randomUUID(); devices.clear(); plans.clear(); devices.set(id, d); return facts(d, id); }); },
    backups: () => ({ backups: mini.list().map(listed), folder: 'Your Windows user folder, AppData\\Local\\LifeRaft\\PrivateBackups' }),
    save: (b) => { const d = device(b); return run('save', async (step) => listed(await mini.save(d.port, d, step))); },
    /* Saves first, always. Then says exactly what would be lost, and waits. */
    'plan-install': (b) => { const d = device(b); if (!d.boards.includes(b.board)) throw new Plain('This program is not for this board.', d.problem || '');
      return run('plan', async (step) => { const c = await mini.save(d.port, d, step), keep = b.gift !== true && (d.running?.board || d.resume) === b.board && mini.canKeep(d, c.name);
        return { copy: listed(c), can_keep: keep, fresh: plan({ what: 'install', d, board: b.board, copy: c.name, gift: b.gift === true }), from: d.running?.version || d.existing?.name || null, to: pack.version }; }); },
    /* A device for somebody else never keeps anything, whatever the page asks for, and is looked at again afterwards. */
    install: (b) => { const p = take(b, 'install'); if (p.gift && b.keep === true) throw new Plain('A device for somebody else keeps nothing of yours.', 'Nothing was written.');
      return run('install', async (step) => { const r = await mini.install(p.d.port, p.d, p.board, b.keep === true, p.copy, step); first = null;
        if (p.gift && (r.owner || !r.label || r.label === p.d.running?.label)) throw Object.assign(new Plain('This Mini is not ready to be given away.', 'It did not start as a new device. Install it again.'), { board: 'written' });
        return { ...r, gift: p.gift }; }); },
    'gift-card': (b) => { if (!PORT.test(b.port) && !b.port?.startsWith?.('test:')) throw new Plain('Choose a device first.');
      return run('gift-card', async (step) => { step('Asking the Mini for its first Wi-Fi...'); const w = await mini.ownerWifi(b.port); if (w.owner) throw new Plain('This Mini has an owner already.', 'A card for the first start only fits a Mini without one.'); return { html: cards.gift(w) }; }); },
    'plan-restore': (b) => { const d = device(b); mini.saved(b.name); return run('plan', async (step) => { const c = await mini.save(d.port, d, step); return { copy: listed(c), plan: plan({ what: 'restore', d, name: b.name, copy: c.name }), from: d.running?.version || d.existing?.name || null }; }); },
    restore: (b) => { const p = take(b, 'restore'); return run('restore', (step) => mini.restore(p.d.port, p.d, p.name, p.copy, step)); },
    'plan-forget': (b) => { const d = device(b); if (!d.running) throw new Plain('There is no Life Raft Mini on this board.'); return run('plan', async (step) => { const c = await mini.save(d.port, d, step); return { copy: listed(c), plan: plan({ what: 'forget', d, copy: c.name }) }; }); },
    forget: (b) => { const p = take(b, 'forget'); return run('forget', (step) => mini.forget(p.d.port, p.d, p.copy, step)); },
    'owner-wifi': (b) => { if (!PORT.test(b.port) && !b.port?.startsWith?.('test:')) throw new Plain('Choose a device first.');
      return run('owner-wifi', async (step) => { step('Asking your Mini for its owner Wi-Fi...'); const w = await mini.ownerWifi(b.port), mark = crypto.createHash('sha256').update(w.password).digest('hex'); if (!w.owner) first = mark;
        return { ...w, wifi_code: cards.wifiCode(w), page_code: cards.pageCode(`http://${w.address}/`), replaced: w.owner && first ? mark !== first : null }; }); },
    hello: (b) => { if (!PORT.test(b.port) && !b.port?.startsWith?.('test:')) throw new Plain('Choose a device first.'); return run('hello', async (step) => { step('Asking your Mini how it is...'); const h = await mini.hello(b.port); return h.type === 'hello' ? { answers: true, product: h.product, version: h.firmware, board: h.board, label: h.label, owner: h.provisioned === true, network: h.network, address: h.address || '192.168.50.1', newest: pack ? pack.version : null } : { answers: false, fault: h.fault === true }; }); },
    card: (b) => ({ html: b.kind === 'label' ? cards.label(String(b.name || ''), b.code === true) : b.kind === 'owner' ? cards.owner() : b.kind === 'recovery' ? cards.recovery() : (() => { throw new Plain('Unknown card.'); })() }),
    ...(memory ? memory.actions({ run }) : {}),
    ...(pi ? pi.actions({ run, plan, take }) : {})
  };

  const s = http.createServer(async (req, res) => {
    const host = '127.0.0.1:' + s.address().port;
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' " + cards.styles + "; img-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host) || req.headers['sec-fetch-site'] === 'cross-site') return res.writeHead(403).end();
    if (req.method === 'GET') { const a = assets.get(req.url); return a ? res.writeHead(200, { 'Content-Type': a[0] }).end(a[1]) : res.writeHead(404).end(); }
    const name = req.url.startsWith('/api/') ? req.url.slice(5) : '', given = Buffer.from(String(req.headers['x-life-raft-key'] || '')), want = Buffer.from(key);
    if (req.method !== 'POST') return res.writeHead(405).end();
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.writeHead(403).end();
    if (name === 'card-file' && memory && req.headers['content-type'] === 'application/octet-stream') {
      if (job && job.state === 'working') { req.resume(); return res.writeHead(409).end(); }
      let called = ''; try { called = decodeURIComponent(String(req.headers['x-life-raft-name'] || '')); } catch { /* refused below */ }
      return memory.receive(called, req, String(req.headers['x-life-raft-collection'] || '')).then((u) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(u)), (e) => { req.resume(); if (!res.headersSent) res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: shown(e) })); });
    }
    if (name === 'pi-file' && pi && req.headers['content-type'] === 'application/octet-stream') {
      if (job && job.state === 'working') return res.writeHead(409).end();
      return pi.receive(req).then((u) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(u)), (e) => res.headersSent || res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: shown(e) })));
    }
    if (!Object.hasOwn(actions, name) || req.headers['content-type'] !== 'application/json') return res.writeHead(404).end();
    const say = (code, o) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    try {
      let text = ''; for await (const c of req) { text += c; if (text.length > 20000) return res.writeHead(413).end(); }
      let body; try { body = JSON.parse(text); } catch { return res.writeHead(400).end(); }
      say(200, await actions[name](body && typeof body === 'object' ? body : {}));
    } catch (e) { say(409, { error: shown(e) }); }
  });
  return Object.assign(s, { key, busy: () => !!job && job.state === 'working' });
}
module.exports = { server };
