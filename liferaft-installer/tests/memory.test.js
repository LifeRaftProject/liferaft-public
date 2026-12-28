'use strict';
/* Memory cards: refused cards, a written one checked with the shared schemas, and the firmware's own code reading it. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { Readable } = require('node:stream');
const { memory, problem } = require('../lib/memory'), { checker } = require('../../liferaft-shared/js/load-schemas');
function card(t, o = {}) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-card-')), root = path.join(dir, 'card'); fs.mkdirSync(root); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const d = { id: 'X:', root, system: 'FAT32', size: 16e9, free: 1e9, name: 'TEST', ...o }; return { dir, root, d, m: memory({ incoming: path.join(dir, 'in'), drives: async () => [d] }) }; }
const all = (root) => fs.readdirSync(root, { recursive: true }).map(String).sort(), step = () => {};

test('cards that are refused', (t) => {
  const { d, root } = card(t); assert.equal(problem(d), null); assert.match(problem({ ...d, system: 'exFAT' }), /FAT32 only/); assert.match(problem({ ...d, system: 'NTFS' }), /does not format/); assert.match(problem({ ...d, system: null }), /cannot read/); assert.match(problem({ ...d, size: 64e9 }), /32 GB/);
  fs.writeFileSync(path.join(root, 'cmdline.txt'), 'x'); assert.match(problem(d), /starts from this card/);
});
test('a collection fits the shared rules, and what was there stays', async (t) => {
  const { m, root, dir } = card(t); fs.writeFileSync(path.join(root, 'holiday.jpg'), 'mine');
  await m.receive('Town map_2026.PDF', Readable.from([Buffer.from('%PDF-1.4 test')])); await m.receive('Lista de números.txt', Readable.from([Buffer.from('uno'), Buffer.from('dos')]));
  await assert.rejects(m.receive('virus.exe', Readable.from(['x'])), /cannot go on the card/); await assert.rejects(m.receive('page.html', Readable.from(['x'])), /cannot go/); await assert.rejects(m.receive('../../x', Readable.from(['x'])), /cannot go/); await assert.rejects(m.receive('empty.pdf', Readable.from([])), /empty/);
  const r = await m.write('X:', 'Our town: maps & lists', step); assert.match(r.id, /^own-our-town-maps-lists-[0-9a-f]{6}$/); assert.equal(r.count, 2);
  const folder = path.join(root, 'liferaft', 'packages', r.id), read = (n) => JSON.parse(fs.readFileSync(path.join(folder, n), 'utf8')), c = checker();
  assert.ok(c.isValid('content-manifest.json', read('manifest.json'))); assert.ok(c.isValid('content-index.json', read('index.json'))); assert.deepEqual(read('index.json').items.map((i) => i.title.en), ['Town map 2026', 'Lista de números']);
  assert.equal(fs.readFileSync(path.join(root, 'holiday.jpg'), 'utf8'), 'mine'); assert.deepEqual(fs.readdirSync(path.join(dir, 'in', 'card')), []);
});
test('a full, missing or failing card leaves nothing behind', async (t) => {
  const { m, d, root } = card(t, { free: 1000 }); await m.receive('a.txt', Readable.from(['abc'])); await assert.rejects(m.write('X:', 'A', step), /too little space/); await assert.rejects(m.write('Y:', 'A', step), /gone/); await assert.rejects(m.write('X:', ' ', step), /name first/);
  d.free = 1e9; const was = fs.createWriteStream; fs.createWriteStream = () => { throw new Error('locked'); }; try { await assert.rejects(m.write('X:', 'A', step), /could not be written/); } finally { fs.createWriteStream = was; } assert.deepEqual(all(root), ['liferaft', path.join('liferaft', 'packages')]);
  await m.write('X:', 'A', step);
});
test('a generated collection name collision never deletes or changes an existing collection', async (t) => {
  const { m, root } = card(t);
  const crypto = require('node:crypto');
  let suffix = 'abcdef';
  t.mock.method(crypto, 'randomBytes', () => Buffer.from(suffix, 'hex'));
  const existing = path.join(root, 'liferaft', 'packages', 'own-a-abcdef');
  fs.mkdirSync(path.join(existing, 'files'), { recursive: true });
  fs.writeFileSync(path.join(existing, 'files', '01.txt'), 'previous document');
  fs.writeFileSync(path.join(existing, 'manifest.json'), 'previous manifest');
  await m.receive('a.txt', Readable.from(['new document']));
  await assert.rejects(m.write('X:', 'A', step));
  assert.equal(fs.readFileSync(path.join(existing, 'files', '01.txt'), 'utf8'), 'previous document');
  assert.equal(fs.readFileSync(path.join(existing, 'manifest.json'), 'utf8'), 'previous manifest');
  // A conflicting directory without a manifest is still not owned by this write.
  fs.unlinkSync(path.join(existing, 'manifest.json'));
  fs.unlinkSync(path.join(existing, 'files', '01.txt'));
  await assert.rejects(m.write('X:', 'A', step));
  assert.deepEqual(fs.readdirSync(existing), ['files']);
  assert.deepEqual(fs.readdirSync(path.join(existing, 'files')), []);
  // A failed collision does not discard the staged documents.
  suffix = '123456';
  const r = await m.write('X:', 'A', step);
  assert.notEqual(r.id, 'own-a-abcdef');
  assert.equal(r.count, 1);
  assert.equal(fs.readFileSync(path.join(root, 'liferaft', 'packages', r.id, 'files', '01.txt'), 'utf8'), 'new document');
  // A later collision with a legitimately completed collection must not
  // replace or remove the previous manifest, index, or document.
  const first = path.join(root, 'liferaft', 'packages', r.id);
  const paths = ['manifest.json', 'index.json', 'files/01.txt'];
  const before = paths.map(n => fs.readFileSync(path.join(first, n)));
  await m.receive('a.txt', Readable.from(['another document']));
  await assert.rejects(m.write('X:', 'A', step));
  for (const [i, n] of paths.entries()) assert.deepEqual(fs.readFileSync(path.join(first, n)), before[i]);
  suffix = '654321';
  const next = await m.write('X:', 'A', step);
  assert.equal(next.count, 1);
  assert.equal(fs.readFileSync(path.join(root, 'liferaft', 'packages', next.id, 'files', '01.txt'), 'utf8'), 'another document');
});

test('the firmware\'s own code reads and publishes it', { timeout: 60000, skip: process.env.LR_RUN_WSL_INTEGRATION !== '1' && 'Opt in with LR_RUN_WSL_INTEGRATION=1 after preparing the isolated firmware host' }, async (t) => {
  const { start } = require('../../liferaft-mini/firmware/tests/test-firmware-contract.js'), { request, PASS } = require('../../liferaft-mini/frontend/tests/contract.js');
  process.env.LR_WORK = ''; const device = await start({ guestPort: 18380, ownerPort: 18381 }); t.after(() => device.stop());
  const m = memory({ incoming: fs.mkdtempSync(path.join(os.tmpdir(), 'lr-in-')), drives: async () => [{ id: 'X:', root: device.card, system: 'FAT32', size: 16e9, free: 1e9, name: '' }] });
  await m.receive('Town map.pdf', Readable.from([Buffer.from('%PDF-1.4 test')])); const r = await m.write('X:', 'Our town', step);
  const W = (method, p, body, cookie) => request(device.owner, method, p, { headers: { 'Content-Type': 'application/json', 'X-Life-Raft': '1', ...(cookie || {}) }, body });
  const s = await W('POST', '/api/v1/setup/commit', { schema: 'liferaft.setup-request/1', passphrase: PASS, hotspot: { ssid: 'Example', access: 'password', password: 'example-only-1', session_minutes: 60, max_guests: 4 }, region: { country: null, emergency_number: null }, power_mode: 'EMERGENCY', client_time: Math.floor(Date.now() / 1000) });
  assert.equal(s.status, 200, s.text); const cookie = { Cookie: String(s.headers['set-cookie']).split(';')[0], 'X-Life-Raft-Token': s.json.token };
  await W('POST', '/api/v1/admin/packages/scan', undefined, cookie); const one = (await W('GET', '/api/v1/admin/state', undefined, cookie)).json.content.packages.find((x) => x.id === r.id); assert.ok(one, 'the Mini lists it'); assert.equal(one.state, 'private');
  const put = await W('PUT', '/api/v1/admin/packages/' + r.id, { visibility: 'public', manifest_sha256: one.manifest_sha256 }, cookie); assert.equal(put.status, 200, put.text);
  for (let i = 0; ; i++) { const c = (await request(device.guest, 'GET', '/api/v1/public/bootstrap')).json; if (c.packages.some((x) => x.id === r.id)) break; assert.ok(i < 40, 'published'); await new Promise((ok) => setTimeout(ok, 250)); }
});
