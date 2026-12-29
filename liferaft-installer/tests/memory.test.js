'use strict';
/* Memory cards: refused cards, a written one checked with the shared schemas, and the firmware's own code reading it. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { Readable } = require('node:stream');
const { memory, problem } = require('../lib/memory'), { checker } = require('../../liferaft-shared/js/load-schemas');
function card(t, o = {}) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-card-')), root = path.join(dir, 'card'); fs.mkdirSync(root); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const d = { id: 'X:', root, system: 'FAT32', size: 16e9, free: 1e9, name: 'TEST', ...o }; return { dir, root, d, m: memory({ incoming: path.join(dir, 'in'), drives: async () => [d] }) }; }
const all = (root) => fs.readdirSync(root, { recursive: true }).map(String).sort(), step = () => {};

test('cards with missing capacity are refused', () => {
  assert.match(problem({ system: 'FAT32', size: 0 }), /cannot read/);
  assert.match(problem({ system: 'FAT32' }), /cannot read/);
});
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

test('reset cancels a pending receipt and excludes its document from the next collection', async (t) => {
  const { m, root, dir } = card(t), { PassThrough } = require('node:stream');
  const stream = new PassThrough();
  const receipt = m.receive('old private.txt', stream).then(value => ({ value }), error => ({ error }));
  stream.write('old private bytes');
  m.clear();
  stream.end('more old bytes');
  const outcome = await receipt;
  assert.match(outcome.error?.message || '', /collection was reset/);
  await m.receive('new.txt', Readable.from(['new synthetic document']));
  const r = await m.write('X:', 'New', step);
  assert.equal(r.count, 1);
  const folder = path.join(root, 'liferaft', 'packages', r.id);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'files')), ['01.txt']);
  assert.equal(fs.readFileSync(path.join(folder, 'files', '01.txt'), 'utf8'), 'new synthetic document');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'in', 'card')), []);
});

test('pending receipt reserves its place and prevents a premature collection write', async (t) => {
  const { m, root } = card(t), { PassThrough } = require('node:stream');
  for (let i = 0; i < 59; i++) await m.receive(i + '.txt', Readable.from(['synthetic']));
  const stream = new PassThrough();
  const receipt = m.receive('last.txt', stream);
  try {
    await assert.rejects(m.receive('too-many.txt', Readable.from(['synthetic'])), /At most 60/);
    await assert.rejects(m.write('X:', 'Premature', step), /collection is busy/);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally { stream.end('last synthetic'); await receipt; }
  const r = await m.write('X:', 'Complete', step);
  assert.equal(r.count, 60);
});

test('a card write keeps the selected documents stable and refuses reset or new receipts', async (t) => {
  const { dir, root, d } = card(t);
  let release;
  const drives = () => new Promise(resolve => { release = () => resolve([d]); });
  const m = memory({ incoming: path.join(dir, 'stable'), drives });
  await m.receive('selected.txt', Readable.from(['selected synthetic document']));
  const writing = m.write('X:', 'Stable', step);
  let r;
  try {
    await assert.rejects(m.receive('late.txt', Readable.from(['not selected'])), /collection is busy/);
    assert.throws(() => m.clear(), /collection is busy/);
    await assert.rejects(m.write('X:', 'Second', step), /collection is busy/);
  } finally { release(); r = await writing; }
  assert.equal(r.count, 1);
  assert.equal(fs.readFileSync(path.join(root, 'liferaft', 'packages', r.id, 'files', '01.txt'), 'utf8'), 'selected synthetic document');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'stable', 'card')), []);
});

test('local installer routes report a busy pending collection and allow reset', async (t) => {
  const { m, root } = card(t), { PassThrough } = require('node:stream');
  const { server } = require('../server');
  const s = server({ tools: { ports: async () => [] }, mini: null, memory: m });
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { s.closeAllConnections(); s.close(resolve); }));
  const post = async (name, value) => fetch('http://127.0.0.1:' + s.address().port + '/api/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Life-Raft-Key': s.key }, body: JSON.stringify(value)
  });
  const { collection } = await (await post('card-drives', {})).json();
  const stream = new PassThrough();
  const receipt = m.receive('unfinished.txt', stream).then(value => ({ value }), error => ({ error }));
  try {
    const response = await post('card-write', { drive: 'X:', title: 'Busy', yes: true, collection });
    assert.equal(response.status, 200);
    const { job } = await response.json();
    let state;
    for (let i = 0; i < 100; i++) {
      state = await (await post('job', { job })).json();
      if (state.state !== 'working') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(state.state, 'failed');
    assert.match(state.error.title, /collection is busy/);
    assert.deepEqual(fs.readdirSync(root), []);
    assert.equal((await post('card-drives', {})).status, 200);
  } finally { stream.end('synthetic'); }
  const outcome = await receipt;
  assert.match(outcome.error?.message || '', /collection was reset/);
});

test('cleanup failure retains only failed temporary folders for retry, never staged selection', async (t) => {
  const { m, root, dir } = card(t), stage = path.join(dir, 'in', 'card');
  await m.receive('one.txt', Readable.from(['old one']));
  await m.receive('two.txt', Readable.from(['old two']));
  const folders = fs.readdirSync(stage).map(n => path.join(stage, n));
  const bad = folders.find(f => fs.readFileSync(path.join(f, 'file'), 'utf8') === 'old one');
  const real = fs.rmSync; let locked = true;
  t.mock.method(fs, 'rmSync', (f, opts) => { if (locked && f === bad) throw Error('synthetic cleanup failure'); return real(f, opts); });
  assert.throws(() => m.clear(), /Temporary documents could not be removed/);
  assert.deepEqual(fs.readdirSync(stage), [path.basename(bad)]);
  await assert.rejects(m.write('X:', 'Old', step), /Choose at least one/);
  locked = false;
  m.clear();
  assert.deepEqual(fs.readdirSync(stage), []);
  await m.receive('new.txt', Readable.from(['new only']));
  const result = await m.write('X:', 'New', step);
  assert.equal(result.count, 1);
  assert.equal(fs.readFileSync(path.join(root, 'liferaft', 'packages', result.id, 'files', '01.txt'), 'utf8'), 'new only');
});

test('successful card write reports cleanup pending without falsely failing the write', async (t) => {
  const { m, root, dir } = card(t), stage = path.join(dir, 'in', 'card');
  await m.receive('selected.txt', Readable.from(['safe card copy']));
  const bad = path.join(stage, fs.readdirSync(stage)[0]), real = fs.rmSync; let locked = true;
  t.mock.method(fs, 'rmSync', (f, opts) => { if (locked && f === bad) throw Error('synthetic cleanup failure'); return real(f, opts); });
  const result = await m.write('X:', 'Saved', step);
  assert.equal(result.cleanup_pending, true);
  assert.equal(result.count, 1);
  assert.equal(fs.readFileSync(path.join(root, 'liferaft', 'packages', result.id, 'files', '01.txt'), 'utf8'), 'safe card copy');
  await assert.rejects(m.write('X:', 'Duplicate', step), /Choose at least one/);
  locked = false;
  m.clear();
  assert.deepEqual(fs.readdirSync(stage), []);
});

test('a canceled receipt preserves its reset error and retries failed folder cleanup', async (t) => {
  const { m, dir } = card(t), { PassThrough } = require('node:stream'), stage = path.join(dir, 'in', 'card');
  const stream = new PassThrough();
  const receipt = m.receive('old.txt', stream).then(value => ({ value }), error => ({ error }));
  const bad = path.join(stage, fs.readdirSync(stage)[0]), real = fs.rmSync; let locked = true;
  t.mock.method(fs, 'rmSync', (f, opts) => { if (locked && f === bad) throw Error('synthetic cleanup failure'); return real(f, opts); });
  m.clear(); stream.end('old synthetic');
  const outcome = await receipt;
  assert.match(outcome.error?.message || '', /collection was reset/);
  assert.deepEqual(fs.readdirSync(stage), [path.basename(bad)]);
  locked = false;
  m.clear();
  assert.deepEqual(fs.readdirSync(stage), []);
});

test('actual interrupted card-file socket cannot repopulate a reset collection', { timeout: 15000 }, async (t) => {
  const { m, root, dir } = card(t), http = require('node:http'), { server } = require('../server');
  const s = server({ tools: { ports: async () => [] }, mini: null, memory: m });
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { s.closeAllConnections(); s.close(resolve); }));
  const url = 'http://127.0.0.1:' + s.address().port + '/api/';
  const post = (name, value) => fetch(url + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Life-Raft-Key': s.key }, body: JSON.stringify(value) });
  const initial = await (await post('card-drives', {})).json();
  assert.equal(typeof initial.collection, 'string');
  const headers = { 'Content-Type': 'application/octet-stream', 'X-Life-Raft-Key': s.key, 'X-Life-Raft-Name': 'old.txt', 'X-Life-Raft-Collection': initial.collection, 'Content-Length': 200 };
  let old;
  const ended = new Promise(resolve => {
    old = http.request(url + 'card-file', { method: 'POST', headers }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode)); response.on('aborted', () => resolve('aborted'));
    });
    old.on('error', () => resolve('aborted'));
    old.write('old synthetic fragment');
  });
  t.after(() => old.destroy());
  const stage = path.join(dir, 'in', 'card');
  for (let i = 0; i < 100 && (!fs.existsSync(stage) || !fs.readdirSync(stage).length); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(fs.existsSync(stage) && fs.readdirSync(stage).length, 'receipt began before reset');
  const reset = await post('card-drives', {});
  assert.equal(reset.status, 200);
  const { collection } = await reset.json();
  assert.notEqual(collection, initial.collection);
  // The reset invalidates this actual socket; the server may abort rather than
  // return a JSON error once the upload stream has been canceled.
  const end = await Promise.race([ended, new Promise(resolve => setTimeout(() => resolve('timeout'), 2000))]);
  if (end === 'timeout') old.destroy();
  assert.ok(end === 'aborted' || end === 409, 'old socket must not survive reset: ' + end);
  const sendDocument = (token, body) => fetch(url + 'card-file', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Life-Raft-Key': s.key, 'X-Life-Raft-Name': 'new.txt', ...(token ? { 'X-Life-Raft-Collection': token } : {}) }, body });
  // A real fresh HTTP request replaying the retired token is not a new receipt.
  for (const token of [initial.collection, undefined]) {
    const stale = await sendDocument(token, 'old replay must not stage');
    assert.equal(stale.status, 409);
    assert.match((await stale.json()).error.title, /collection was reset/);
    assert.equal((await post('card-write', { drive: 'X:', title: 'Stale', yes: true, collection: token })).status, 409);
  }
  const current = await sendDocument(collection, 'new synthetic only');
  assert.equal(current.status, 200);
  const response = await post('card-write', { drive: 'X:', title: 'New', yes: true, collection });
  const { job } = await response.json();
  let state;
  for (let i = 0; i < 100; i++) {
    state = await (await post('job', { job })).json();
    if (state.state !== 'working') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(state.state, 'done');
  assert.equal(state.result.count, 1);
  assert.equal(fs.readFileSync(path.join(root, 'liferaft', 'packages', state.result.id, 'files', '01.txt'), 'utf8'), 'new synthetic only');
  assert.deepEqual(fs.readdirSync(stage), []);
  assert.equal((await sendDocument(collection, 'replay after completed write')).status, 409);
  assert.equal((await post('card-write', { drive: 'X:', title: 'Replay', yes: true, collection })).status, 409);
});

test('a late HTTP upload from an earlier reset cannot be admitted as a new receipt', async (t) => {
  const { m, root } = card(t), { server } = require('../server');
  const s = server({ tools: { ports: async () => [] }, mini: null, memory: m });
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { s.closeAllConnections(); s.close(resolve); }));
  const url = 'http://127.0.0.1:' + s.address().port + '/api/';
  const reset = () => fetch(url + 'card-drives', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Life-Raft-Key': s.key }, body: '{}' });
  const before = await (await reset()).json();
  await reset();
  // On the prior implementation reset returned no token and the server
  // ignored the supplied header, accepting this retired intent as fresh.
  const late = await fetch(url + 'card-file', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Life-Raft-Key': s.key, 'X-Life-Raft-Name': 'retired.txt', 'X-Life-Raft-Collection': before.collection || 'retired-synthetic-generation' }, body: 'retired synthetic' });
  assert.equal(late.status, 409);
  assert.match((await late.json()).error.title, /collection was reset/);
  assert.deepEqual(fs.readdirSync(root), []);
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
