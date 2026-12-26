'use strict';
/* A Raspberry Pi Life Raft made of nothing. Its pages have the same words as the real templates. */
const http = require('node:http'), https = require('node:https'), crypto = require('node:crypto');
const layer = crypto.randomBytes(300000);
function updateFile(version, o = {}) { const m = JSON.stringify({ what: 'Life Raft update 1', version, base: '20260101.0000', bytes: layer.length, sha256: crypto.createHash('sha256').update(layer).digest('hex'), news: 'One new thing\nAnother one', ...o }); return Buffer.concat([Buffer.from(`${m}\n${'ab'.repeat(64)}\n`), layer]); }
function seal(password, parts) {
  const salt = crypto.randomBytes(16), nonce = crypto.randomBytes(12), head = Buffer.from(JSON.stringify({ what: 'Life Raft backup 1', salt: salt.toString('hex'), nonce: nonce.toString('hex') })), key = crypto.scryptSync(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 2 ** 28 });
  const c = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 }); c.setAAD(head);
  const plain = Buffer.concat(Object.entries(parts).flatMap(([name, d]) => [Buffer.from(JSON.stringify({ name, bytes: d.length }) + '\n'), Buffer.from(d)])), body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([head, Buffer.from('\n'), body, c.getAuthTag()]);
}
async function hub({ cert, key }) {
  const h = { version: '2.0.0-beta.4', password: 'correct horse battery', wifi: 'one', waiting: null, failed: null, trial: 0, down: 0, spoil: null, late: false, seen: [], strict: true };
  const sessions = new Map();
  const page = (k) => h.odd ? '<h1>Another design</h1>' : `<input type="hidden" name="key" value="${k}"><dl class="facts"><dt>Power</dt><dd class="good">Mains &amp; battery, isn&#x27;t weak</dd><dt>Memory card</dt><dd class="good">Fine</dd></dl><p class="fine">Running update <b>${h.version}</b>${h.trial > 0 ? ' (2-minute health trial in progress)' : ''}.\n${h.waiting ? ` Version <b>${h.waiting}</b> will activate on the next restart.` : ''}</p>${h.failed ? `<p><b>Automatic rollback:</b> Version ${h.failed} failed startup` : ''}`;
  const restart = () => { h.down = 3; sessions.clear(); if (h.waiting) { if (h.breaks) h.failed = h.waiting; else if (h.sleepy) h.asleep = h.waiting; else { h.version = h.waiting; h.trial = 2; } h.waiting = null; } };
  const app = async (q, r) => {
    const all = []; for await (const c of q) all.push(c); const body = Buffer.concat(all), url = q.url;
    if (h.down > 0) { h.down--; return q.socket.destroy(); }
    h.seen.push(`${q.method} ${url}`);
    const to = (x, more = {}) => r.writeHead(303, { location: x, ...more }).end(), form = () => Object.fromEntries(new URLSearchParams(body.toString()));
    if (h.strict && q.headers.host !== '192.168.51.1') return r.writeHead(421).end();
    if (q.method === 'POST' && q.headers.origin !== 'https://192.168.51.1') return r.writeHead(403).end();
    if (url === '/signin') { if (q.method === 'GET') return r.end('<h1>Sign in</h1>'); const p = form().password; if (h.slow) return r.end('Too many tries. Wait 30 seconds.'); if (p !== h.password && p !== 'CODE') return r.end('That password isn\'t right.'); const t = crypto.randomUUID(); sessions.set(t, { key: crypto.randomUUID(), code: p === 'CODE' }); return to('/', { 'set-cookie': `__Host-liferaft=${t}; Path=/; Secure` }); }
    const s = sessions.get(/__Host-liferaft=([\w-]+)/.exec(q.headers.cookie || '')?.[1]); if (!s) return to('/signin'); if (s.code) return to('/settings');
    if (url === '/hub/status') { if (!h.modern) return to('/'); const trial = h.trial > 0; if (trial) h.trial--; return r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ format: 1, product: 'life-raft-pi', version: h.version, key: s.key, password_again: false, there: !h.silent, updates: h.cardless ? null : { running: h.version, on_trial: trial, waiting: h.waiting, failed: h.failed, asleep: h.asleep || null }, enough_power: !h.empty, checks: [{ what: 'Power', level: 'good', text: 'Mains & battery' }] })); }
    if (url === '/hub') { const x = page(s.key); if (h.trial > 0) h.trial--; return r.end(x); }
    const text = body.toString('latin1'), k = url === '/hub/update' || url === '/hub/restore' ? /name="key"\r\n\r\n([^\r]+)/.exec(text)?.[1] : form().key; if (k !== s.key) return to('/hub?problem=form');
    if (h.late && url !== '/hub/power') return to('/again?late=1&to=%2Fhub');
    const file = () => { const i = text.indexOf('octet-stream\r\n\r\n') + 16; return body.subarray(i, text.lastIndexOf('\r\n--')); };
    if (url === '/hub/backup') { if (form().password !== h.password) return to('/hub?problem=wrong'); const d = seal(h.spoil === 'backup' ? 'something else' : h.password, { 'about.json': JSON.stringify({ version: h.version }), 'hub.json': JSON.stringify({ wifi: h.wifi, password: h.password }), 'device.json': '{}', ...(h.vault ? { 'vault.kdbx': 'x' } : {}) }); return r.writeHead(200, { 'content-type': 'application/octet-stream' }).end(d); }
    if (url === '/hub/update') { if (h.refuse) return to('/hub?problem=' + h.refuse); const m = JSON.parse(file().subarray(0, file().indexOf(10))); h.waiting = m.version; return to('/hub?done=update'); }
    if (url === '/hub/power') { r.end('<h1>Restarting</h1>'); return restart(); }
    if (url === '/hub/restore') { const pw = /name="password"\r\n\r\n([^\r]+)/.exec(text)[1]; h.restored = file(); h.password = pw; h.wifi = 'one'; r.end('<h1>Restarting</h1>'); return restart(); }
    r.writeHead(404).end();
  };
  const secure = https.createServer({ cert, key }, app), plain = http.createServer((q, r) => q.url === '/life-raft-hub.crt' && !h.gone ? r.end(cert) : r.writeHead(404).end());
  await Promise.all([secure, plain].map((s) => new Promise((ok) => s.listen(0, '127.0.0.1', ok))));
  return Object.assign(h, { connect: { host: '127.0.0.1', secure: secure.address().port, plain: plain.address().port }, close: () => { for (const s of [secure, plain]) { s.close(); s.closeAllConnections(); } } });
}
module.exports = { hub, updateFile };
