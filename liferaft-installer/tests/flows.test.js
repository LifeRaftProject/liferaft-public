'use strict';
/* The installer's rules, through its real local server, with a pretend board. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), crypto = require('node:crypto');
const { mini } = require('../lib/mini'), firmware = require('../lib/firmware'), { server } = require('../server'), { board, descriptor, table, LOST, LOST_WRITING } = require('./pretend-board'), { explain } = require('../lib/tools');
// Default to a fresh synthetic package; real builds require an explicit path and matching local trust.
const fixture=require('./signed-fixture').factory(), fixtureDir=fs.mkdtempSync(path.join(os.tmpdir(),'lr-sim-firmware-'));
test.after(()=>fs.rmSync(fixtureDir,{recursive:true,force:true}));
const PACK=process.env.LR_FIRMWARE || fixture.make(path.join(fixtureDir,'firmware'),'0.1.0-alpha.7');
const trust=process.env.LR_FIRMWARE?JSON.parse(fs.readFileSync(path.join(__dirname,'../trust.json'))):fixture.trust;
const pack=firmware.load(PACK,trust), CLASSIC=pack.boards.find(b=>b.id==='esp32-classic-4mb');

async function open(t, b, p = pack) {
  const backups = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-backups-'));
  const s = server({ tools: b.tools, pack: p, mini: mini({ tools: b.tools, pack: p, backups, wait: 1 }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.close(); s.closeAllConnections(); fs.rmSync(backups, { recursive: true, force: true }); });
  const raw = (o, body) => new Promise((r, j) => { const q = http.request({ host: '127.0.0.1', port: s.address().port, ...o }, (a) => { let x = ''; a.on('data', (c) => { x += c; }); a.on('end', () => r({ status: a.statusCode, headers: a.headers, text: x })); }); q.on('error', j); q.end(body); });
  const ask = async (name, body = {}) => { const r = await raw({ method: 'POST', path: '/api/' + name, headers: { 'Content-Type': 'application/json', 'X-Life-Raft-Key': s.key } }, JSON.stringify(body)); return { status: r.status, ...(r.text ? JSON.parse(r.text) : {}) }; };
  const work = async (name, body) => { const r = await ask(name, body); if (!r.job) return { failed: r.error }; for (;;) { const j = await ask('job', { job: r.job }); if (j.state === 'done') return { ...j.result, steps: j.steps }; if (j.state === 'failed') return { failed: j.error, steps: j.steps }; await new Promise((x) => setTimeout(x, 5)); } };
  return { s, raw, ask, work, backups };
}
const factory = (b) => { table(0x10000).copy(b.flash, 0x8000); descriptor('esphome', '2026.1.0').copy(b.flash, 0x10000); b.flash.write('home secret', 0x300000); return b; };
const same = (b, copy) => assert.ok(b.flash.equals(copy), 'the flash is byte for byte the same');
const files = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('board-'));

test('a new board: look, save, install, start, first Wi-Fi', async (t) => {
  const b = factory(board()), before = Buffer.from(b.flash), i = await open(t, b);
  const d = await i.work('look', { port: 'COM7' });
  assert.deepEqual([d.chip, d.revision, d.flash_mb, d.boards, d.existing.name, d.running], ['ESP32-D0WD-V3', '3.1', 4, ['esp32-classic-4mb'], 'esphome', null]);
  assert.equal(b.writes, 0); assert.ok(!JSON.stringify(d).includes('aa:bb'), 'the board\'s own number stays inside');
  const plan = await i.work('plan-install', { device: d.device, board: d.boards[0] });
  assert.equal(plan.can_keep, false); same(b, before);
  const folder = path.join(i.backups, files(i.backups)[0]); assert.ok(fs.readFileSync(path.join(folder, 'private.bin')).equals(before));
  assert.match((await i.work('install', { plan: plan.fresh })).failed.title, /not confirmed/); same(b, before);
  assert.match((await i.work('install', { plan: plan.fresh, yes: true })).failed.title, /not confirmed/, 'a plan is used up by the first try'); same(b, before);
  const again = await i.work('plan-install', { device: d.device, board: d.boards[0] });
  const r = await i.work('install', { plan: again.fresh, yes: true });
  assert.deepEqual([r.version, r.owner, r.network], [pack.version, false, 'owner']);
  assert.deepEqual(r.steps.map((s) => s.text), ['Checking that nothing changed...', 'Installing Life Raft Mini...', 'Checking every byte...', 'Starting your device...', 'Checking Wi-Fi...']);
  const now = Buffer.from(b.flash); assert.notEqual(now[b.log], 255, 'the new program has started'); now[b.log] = 255; assert.ok(now.equals(firmware.whole(CLASSIC)), 'nothing of the old program is left');
  assert.equal(fs.existsSync(path.join(i.backups, 'unfinished.json')), false);
  const w = await i.work('owner-wifi', { port: 'COM7' }); assert.equal(w.password, 'first-password'); assert.ok(w.wifi_code.startsWith('data:image/svg+xml'));
  b.flash[b.settings] = 1;
  const w2 = await i.work('owner-wifi', { port: 'COM7' }); assert.equal(w2.replaced, true); assert.equal((await i.work('hello', { port: 'COM7' })).owner, true);
});
test('a newer version keeps the owner and the settings, and touches nothing else', async (t) => {
  const b = board({ network: 'guest' }); firmware.whole(CLASSIC).copy(b.flash); b.flash.write('0.1.0-alpha.1\0\0\0', 0x20000 + 48); b.flash.fill(7, b.settings, b.settings + 0x20000);
  const i = await open(t, b), d = await i.work('look', { port: 'COM7' }); assert.equal(b.starts, 1, 'three quick starts would open the owner Wi-Fi');
  assert.deepEqual([d.running.version, d.running.owner, d.running.address], ['0.1.0-alpha.1', true, '192.168.50.1']);
  const plan = await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' }); assert.equal(plan.can_keep, true); assert.equal(b.starts, 2);
  const r = await i.work('install', { plan: plan.fresh, yes: true, keep: true }); assert.equal(b.starts, 3);
  assert.deepEqual([r.version, r.owner, r.network, r.address], [pack.version, true, 'guest', '192.168.219.1']);
  assert.ok(b.flash.subarray(b.settings, b.log).every((x) => x === 7));
});
test('for somebody else: nothing is kept, and a card for the first start', async (t) => {
  const b = board({ network: 'guest' }); firmware.whole(CLASSIC).copy(b.flash); b.flash.fill(7, b.settings, b.settings + 0x20000); for (const at of [0x9000, 0x1f0000, 0x3f0000]) b.flash.write('CANARY household', at);
  const i = await open(t, b), d = await i.work('look', { port: 'COM7' }); assert.equal(d.running.owner, true);
  assert.match((await i.work('gift-card', { port: 'COM7' })).failed.title, /has an owner/);
  let plan = await i.work('plan-install', { device: d.device, board: CLASSIC.id, gift: true }); assert.equal(plan.can_keep, false); const before = Buffer.from(b.flash);
  assert.match((await i.ask('install', { plan: plan.fresh, yes: true, keep: true })).error.title, /keeps nothing/); same(b, before);
  plan = await i.work('plan-install', { device: d.device, board: CLASSIC.id, gift: true });
  assert.match((await i.work('install', { plan: plan.fresh, yes: true })).failed.title, /not ready to be given away/, 'a board that comes back with its old name is refused');
  b.label = 'C3D4'; plan = await i.work('plan-install', { device: d.device, board: CLASSIC.id, gift: true });
  const r = await i.work('install', { plan: plan.fresh, yes: true }); assert.deepEqual([r.gift, r.owner, r.label], [true, false, 'C3D4']);
  const now = Buffer.from(b.flash); now[b.log] = 255; assert.ok(now.equals(firmware.whole(CLASSIC)), 'the whole board is new'); assert.equal(now.indexOf('CANARY'), -1);
  const { html } = await i.work('gift-card', { port: 'COM7' }); assert.ok(html.includes('first-password') && html.includes('Tu Life Raft Mini') && html.includes('Created by Robel'));
  assert.equal((html.match(/<svg/g) || []).length, 2); assert.ok(!/https?:\/\/(?!192\.168\.|www\.w3\.org)/.test(html), 'no address of anybody'); assert.ok(!/<script|A1B2/.test(html));
});
test('lost passphrase: only the settings go', async (t) => {
  const b = board(); firmware.whole(CLASSIC).copy(b.flash); b.flash.fill(7, b.settings, b.settings + 0x20000); b.flash.fill(9, 0x9000, 0xf000);
  const i = await open(t, b), d = await i.work('look', { port: 'COM7' }), plan = await i.work('plan-forget', { device: d.device });
  assert.equal(b.writes, 0); const r = await i.work('forget', { plan: plan.plan, yes: true });
  assert.equal(r.owner, false); assert.ok(b.flash.subarray(b.settings, b.log).every((x) => x === 255)); assert.equal(b.flash[0x9000], 9);
});
test('backup and way back', async (t) => {
  const b = factory(board()), before = Buffer.from(b.flash), i = await open(t, b), d = await i.work('look', { port: 'COM7' });
  const c = await i.work('save', { device: d.device }), p = await i.work('plan-install', { device: d.device, board: d.boards[0] });
  await i.work('install', { plan: p.fresh, yes: true });
  const d2 = await i.work('look', { port: 'COM7' }), back = await i.work('plan-restore', { device: d2.device, name: c.name });
  const r = await i.work('restore', { plan: back.plan, yes: true }); assert.equal(r.was, 'esphome 2026.1.0'); same(b, before);
  assert.equal(files(i.backups).length, 3, 'no copy was overwritten');
  /* another board of the same kind, a damaged copy, a made-up name */
  b.mac = 'aa:bb:cc:dd:ee:02'; const other = await i.work('look', { port: 'COM7' }), p2 = await i.work('plan-restore', { device: other.device, name: c.name });
  assert.match((await i.work('restore', { plan: p2.plan, yes: true })).failed.title, /another board/); same(b, before);
  fs.writeFileSync(path.join(i.backups, c.name, 'private.bin'), Buffer.alloc(4194304)); assert.match((await i.work('plan-restore', { device: other.device, name: c.name })).failed.title, /damaged/);
  assert.match((await i.work('plan-restore', { device: other.device, name: '../x' })).failed.title, /not found/);
});
test('cable pulled while writing: said plainly, remembered, and repaired by installing again', async (t) => {
  const b = factory(board()), i = await open(t, b), d = await i.work('look', { port: 'COM7' }), p = await i.work('plan-install', { device: d.device, board: d.boards[0] });
  b.cut = true; const r = await i.work('install', { plan: p.fresh, yes: true });
  assert.match(r.failed.title, /no longer connected/); assert.equal(r.failed.board, 'partly'); assert.equal((await i.ask('about')).unfinished, true); b.connected = true;
  const d2 = await i.work('look', { port: 'COM7' }), p2 = await i.work('plan-install', { device: d2.device, board: 'esp32-classic-4mb' });
  assert.equal((await i.work('install', { plan: p2.fresh, yes: true })).version, pack.version); assert.equal((await i.ask('about')).unfinished, false);
});
/* ---- Cables and PCs that lose data, as seen on a real board on December 25, 2026 ---- */
const mine = (version = '0.1.0-alpha.1') => { const b = board({ network: 'guest' }); firmware.whole(CLASSIC).copy(b.flash); b.flash.write(version + '\0\0\0', 0x20000 + 48); b.flash.fill(7, b.settings, b.log); return b; };
const of = (b, verb) => b.calls.filter((c) => c.includes(verb)), speed = (c) => Number(c[c.indexOf('--baud') + 1]);
test('data lost at the fast speed: the copy goes on more slowly, is complete, and installing uses the speed that worked', async (t) => {
  const b = mine(), i = await open(t, b), d = await i.work('look', { port: 'COM7' }); b.calls.length = 0;
  b.loses = (verb, baud, from) => verb === 'read-flash' && baud === 460800 && from >= 0x100000;
  const plan = await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' });
  assert.equal(plan.failed, undefined); assert.equal(b.writes, 0); assert.equal(plan.can_keep, true);
  const reads = of(b, 'read-flash'); assert.deepEqual(reads.map(speed), [460800, 460800, 230400, 230400, 230400, 230400, 230400, 230400]);
  assert.ok(reads.every((c) => c[c.indexOf('--after') + 1] === 'no-reset'), 'the program does not start in between');
  const copy = fs.readFileSync(path.join(i.backups, files(i.backups)[0], 'private.bin')), now = Buffer.from(b.flash); now[b.log] = copy[b.log]; assert.ok(copy.equals(now), 'the copy is what was on the board'); assert.deepEqual(fs.readdirSync(path.join(i.backups, files(i.backups)[0])).sort(), ['private.bin', 'record.json']);
  assert.match(plan.steps[0].note, /more slowly/); assert.equal(plan.steps[0].text, 'Saving your existing software...');
  b.calls.length = 0; const r = await i.work('install', { plan: plan.fresh, yes: true, keep: true }); assert.equal(r.version, pack.version);
  assert.ok(of(b, 'write-flash').length > 1 && of(b, 'write-flash').every((c) => speed(c) === 230400)); assert.ok(b.flash.subarray(b.settings, b.log).every((x) => x === 7)); assert.equal((await i.ask('about')).unfinished, false);
  for (const f of CLASSIC.files) assert.ok(b.flash.subarray(f.offset, f.offset + f.size).equals(fs.readFileSync(f.path)), f.role);
});
test('data lost now and then at every speed: smaller pieces get through', async (t) => {
  const b = factory(board()), before = Buffer.from(b.flash), i = await open(t, b), d = await i.work('look', { port: 'COM7' }); let n = 0; b.calls.length = 0;
  b.loses = (verb, baud, from, length) => verb === 'read-flash' && (baud > 115200 || (length > 65536 && n++ % 3 !== 2));
  const c = await i.work('save', { device: d.device }); assert.equal(c.failed, undefined); assert.ok(fs.readFileSync(path.join(i.backups, c.name, 'private.bin')).equals(before));
  assert.ok(new Set(of(b, 'read-flash').map((x) => x[x.indexOf('read-flash') + 2])).size > 3); same(b, before);
});
test('a cable that always loses data: says at which step, that nothing was written, and leaves the board running', async (t) => {
  const b = mine(), i = await open(t, b), d = await i.work('look', { port: 'COM7' }), before = Buffer.from(b.flash), starts = b.starts; b.calls.length = 0;
  b.loses = (verb) => verb === 'read-flash'; const r = await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' });
  assert.deepEqual([r.failed.title, r.failed.step, r.failed.board], ['The board stopped answering.', 'Saving your existing software...', 'same']); assert.match(r.failed.help, /several times, also slowly/); assert.match(r.failed.details, /transfer stopped|No more data/); assert.ok(!r.failed.details.includes('aa:bb'));
  assert.deepEqual([...new Set(of(b, 'read-flash').map(speed))], [460800, 230400, 115200]); assert.equal(of(b, 'read-flash').length, 7); assert.equal(b.starts, starts + 1, 'its program runs again');
  assert.equal(b.writes, 0); assert.deepEqual(files(i.backups), []); assert.equal((await i.ask('about')).unfinished, false); before[b.log] = b.flash[b.log]; same(b, before);
});
test('a pulled cable is not tried again and again', async (t) => {
  const b = mine(), i = await open(t, b), d = await i.work('look', { port: 'COM7' }); b.calls.length = 0; b.connected = false;
  const r = await i.work('save', { device: d.device }); assert.deepEqual([r.failed.title, r.failed.board], ['The device is no longer connected.', 'same']); assert.equal(b.calls.length, 1);
});
test('data lost while writing: the same piece is written again until all of it is right', async (t) => {
  const b = mine(), i = await open(t, b), d = await i.work('look', { port: 'COM7' }), plan = await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' }); let n = 0;
  b.loses = (verb) => (verb === 'write-flash' && n++ % 2 === 0) || (verb === 'verify-flash' && n++ === 0);
  const r = await i.work('install', { plan: plan.fresh, yes: true, keep: true }); assert.equal(r.version, pack.version); assert.equal(r.owner, true); assert.ok(n > 4);
  for (const f of CLASSIC.files) assert.ok(b.flash.subarray(f.offset, f.offset + f.size).equals(fs.readFileSync(f.path)), f.role); assert.ok(b.flash.subarray(b.settings, b.log).every((x) => x === 7)); assert.equal((await i.ask('about')).unfinished, false);
});
test('writing fails for good: says that the board is incomplete, and the settings can still be kept afterwards', async (t) => {
  const b = mine(), i = await open(t, b), d = await i.work('look', { port: 'COM7' }), plan = await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' });
  b.loses = (verb, baud, from) => verb === 'write-flash' && from >= 0x80000; const r = await i.work('install', { plan: plan.fresh, yes: true, keep: true });
  assert.deepEqual([r.failed.board, r.failed.step], ['partly', 'Installing Life Raft Mini...']); assert.equal((await i.ask('about')).unfinished, true);
  b.boots = false; const d2 = await i.work('look', { port: 'COM7' }); assert.equal(d2.running, null); b.loses = (verb) => verb === 'read-flash';
  assert.equal((await i.work('plan-install', { device: d2.device, board: 'esp32-classic-4mb' })).failed.board, 'partly', 'a later fault does not hide that the board is incomplete');
  b.loses = null; const again = await i.work('plan-install', { device: d2.device, board: 'esp32-classic-4mb' }); assert.equal(again.can_keep, true);
  b.boots = true; const r2 = await i.work('install', { plan: again.fresh, yes: true, keep: true }); assert.deepEqual([r2.version, r2.owner], [pack.version, true]); assert.ok(b.flash.subarray(b.settings, b.log).every((x) => x === 7)); assert.equal((await i.ask('about')).unfinished, false);
});
test('no contact before the first byte: the board counts as unchanged', async (t) => {
  const b = mine(), i = await open(t, b), d = await i.work('look', { port: 'COM7' }), plan = await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' });
  b.fail = (verb) => verb === 'write-flash'; b.said = "A fatal error occurred: Could not open COM7, the port is busy or doesn't exist.\n(could not open port 'COM7': PermissionError(13, 'Access is denied.', None, 5))";
  const r = await i.work('install', { plan: plan.fresh, yes: true, keep: true }); assert.deepEqual([r.failed.title, r.failed.board], ['The installer could not access this USB port.', 'same']); assert.equal((await i.ask('about')).unfinished, false); assert.equal(b.writes, 0);
});
test('the tool\'s own words are understood', () => {
  const kind = (t) => explain(t).kind;
  assert.deepEqual(LOST.map(kind), ['lost', 'lost']); assert.deepEqual([kind(LOST_WRITING), explain(LOST_WRITING).began, explain(LOST[0]).began], ['lost', true, false]);
  assert.equal(kind("A fatal error occurred: Could not open COM99, the port is busy or doesn't exist.\n(could not open port 'COM99': FileNotFoundError(2, 'The system cannot find the file specified.', None, 2))"), 'gone');
  assert.equal(kind("Could not open COM4, the port is busy or doesn't exist.\n(could not open port 'COM4': PermissionError(13, 'Access is denied.', None, 5))"), 'busy');
  assert.equal(kind(LOST[0] + "\nClearCommError failed (PermissionError(13, 'The device does not recognize the command.', None, 22))"), 'gone');
  assert.equal(kind('A fatal error occurred: Failed to connect to ESP32: No serial data received.'), 'silent'); assert.equal(kind(LOST[0].replace('Packet content transfer stopped', 'Invalid head of packet (0x08)')), 'lost'); assert.equal(kind('Verification failed (digest mismatch).'), 'differs');
});
test('a program that does not start is not called ready', async (t) => {
  const b = factory(board()), i = await open(t, b), d = await i.work('look', { port: 'COM7' }), p = await i.work('plan-install', { device: d.device, board: d.boards[0] });
  b.boots = false; assert.match((await i.work('install', { plan: p.fresh, yes: true })).failed.title, /fault while starting/);
});
test('the board was swapped after the backup', async (t) => {
  const b = factory(board()), i = await open(t, b), d = await i.work('look', { port: 'COM7' }), p = await i.work('plan-install', { device: d.device, board: d.boards[0] });
  b.mac = 'aa:bb:cc:dd:ee:09'; const n = b.writes, starts = b.starts, r = await i.work('install', { plan: p.fresh, yes: true }); assert.match(r.failed.title, /different board/); assert.equal(r.failed.board, 'same'); assert.equal(b.writes, n); assert.equal(b.starts, starts + 1, 'the other board runs again');
});
test('a copy that can\'t be made or checked stops everything', async (t) => {
  const b = factory(board()), i = await open(t, b), d = await i.work('look', { port: 'COM7' });
  for (const verb of ['read-flash', 'verify-flash']) { b.fail = (v) => v === verb; const r = await i.work('plan-install', { device: d.device, board: d.boards[0] }); assert.ok(r.failed); assert.equal(r.fresh, undefined); }
  assert.equal(b.writes, 0);
});
for (const [name, o, want] of [['too old a chip', { revision: '1.0' }, /revision 1.0/], ['too little memory', { size: 2 }, /2 MB/], ['unknown memory size', { size: null }, /could not be read/], ['another chip', { chip: 'ESP32-C3' }, /does not support/], ['an ESP32-P4', { chip: 'ESP32-P4' }, /does not support/], ['a locked board', { locked: true }, /locked/]])
  test('refused: ' + name, async (t) => { const b = board(o), i = await open(t, b), d = await i.work('look', { port: 'COM7' }); assert.deepEqual(d.boards, []); assert.match(d.problem, want); assert.ok((await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' })).failed); assert.equal(b.writes, 0); });
test('an ESP32-S3 gets only its own program', async (t) => {
  const b = board({ chip: 'ESP32-S3', revision: '0.2', size: 8, features: 'Wi-Fi, BT 5 (LE), Embedded PSRAM 8MB' }), i = await open(t, b), d = await i.work('look', { port: 'COM7' });
  assert.deepEqual([d.boards, d.psram_mb], [['xiao-esp32s3-sense'], 8]); assert.ok((await i.work('plan-install', { device: d.device, board: 'esp32-classic-4mb' })).failed); assert.equal(b.writes, 0);
});
test('a changed, foreign or incomplete package is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pack-'));
  try {
    const fresh = () => { fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync(PACK, dir, { recursive: true }); };
    fresh(); assert.equal(firmware.load(dir,trust).version, pack.version);
    const app = path.join(dir, 'esp32-classic-4mb', 'liferaft-mini.bin'), a = fs.readFileSync(app); a[5000] ^= 1; fs.writeFileSync(app, a); assert.throws(() => firmware.load(dir,trust), /incomplete/);
    fresh(); fs.writeFileSync(path.join(dir, 'manifest.json'), fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace('"offset": 131072', '"offset": 65536')); assert.throws(() => firmware.load(dir,trust), /not genuine/);
    fresh(); assert.throws(() => firmware.load(dir, { development: crypto.randomBytes(32).toString('hex'), release: null }), /not genuine/);
    fresh(); assert.throws(() => firmware.load(dir, { development: null, release: trust.development }), /incomplete/, 'a test package can\'t pass as a release');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('only the opened page may use the server', async (t) => {
  const b = board(), i = await open(t, b), good = { 'Content-Type': 'application/json', 'X-Life-Raft-Key': i.s.key }, post = (headers) => i.raw({ method: 'POST', path: '/api/ports', headers }, '{}');
  assert.equal((await post(good)).status, 200);
  assert.equal((await post({ ...good, 'X-Life-Raft-Key': 'x' })).status, 403); assert.equal((await post({ 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await post({ ...good, Origin: 'http://example.org' })).status, 403); assert.equal((await post({ ...good, Host: 'example.org' })).status, 403); assert.equal((await post({ ...good, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await post({ ...good, 'Content-Type': 'text/plain' })).status, 404);
  assert.equal((await i.raw({ path: '/server.js' })).status, 404); assert.equal((await i.raw({ path: '/../main.js' })).status, 404); assert.equal((await i.raw({ method: 'PUT', path: '/' })).status, 405);
  assert.ok(!(await i.raw({ path: '/' })).text.includes(i.s.key), 'the key is not on the page');
  assert.ok((await i.ask('look', { port: 'COM7; del' })).error); assert.ok((await i.ask('constructor')).status === 404);
});
test('one piece of work at a time', async (t) => {
  const b = board(), i = await open(t, b); let go; const wait = new Promise((r) => { go = r; }), was = b.tools.ports; b.tools.ports = async () => { await wait; return was(); };
  const one = await i.ask('look', { port: 'COM7' }), two = await i.ask('look', { port: 'COM7' }); assert.match(two.error.title, /busy/); go(); assert.ok(one.job);
});
