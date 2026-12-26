'use strict';
/* The Raspberry Pi part of the installer against a pretend hub, and against the hub's own program in its preview mode. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process'), { Readable } = require('node:stream');
const { pi, unpack, readHub } = require('../lib/pi'), { hub, updateFile } = require('./pretend-hub');
const mnt = (f) => f.replace(/\\/g, '/').replace(/^([A-Z]):/i, (_, d) => '/mnt/' + d.toLowerCase());
const { makeCertificate } = require('../../liferaft-shared/tests/tls-fixture');
const make = () => makeCertificate({ name: 'test.invalid', ip: '192.168.51.1' });
const pair = make();
async function open(t, o = {}) { const h = Object.assign(await hub(pair), o), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pi-')); t.after(() => { h.close(); fs.rmSync(dir, { recursive: true, force: true }); }); const p = pi({ backups: path.join(dir, 'b'), incoming: path.join(dir, 'i'), connect: h.connect, pause: 10, patience: 8000 }); return { h, p, dir, give: async (f) => { await p.receive(Readable.from([f])); return path.join(dir, 'i', 'update.liferaft'); } }; }
const steps = () => { const s = []; return Object.assign((x) => { if (x) s.push(x); }, { s }); };

test('find, sign in, health', async (t) => {
  const { h, p } = await open(t); assert.equal((await p.find()).first, true); await assert.rejects(p.signIn('wrong'), /not right/);
  const x = await p.signIn(h.password); assert.deepEqual([x.version, x.trial, x.waiting, x.failed, x.condition[0].text], ['2.0.0-beta.4', false, null, null, 'Mains & battery, isn\'t weak']);
  h.slow = true; await assert.rejects(p.signIn('x'), (e) => /Wait 30/.test(e.help)); h.slow = false; await assert.rejects(p.signIn('CODE'), /one-time code/); h.odd = true; await assert.rejects(p.signIn(h.password), /not known/);
});
test('nothing there, and another hub than before', async (t) => {
  const { h, p } = await open(t); h.gone = true; await assert.rejects(p.find(), /No Life Raft/); h.gone = false;
  await p.find(); assert.equal((await p.find()).other, false);
});
test('a different certificate than the one shown is refused', async (t) => { const { h } = await open(t), other = await hub(make()); t.after(() => other.close()); const p = pi({ backups: os.tmpdir(), incoming: os.tmpdir(), connect: { ...h.connect, secure: other.connect.secure } }); await assert.rejects(p.find(), /No Life Raft/); });
test('update: saves first is the page\'s rule, sends, restarts, waits for the trial', async (t) => {
  const { h, p, give } = await open(t); await p.find(); await p.signIn(h.password); const s = steps(), r = await p.update(await give(updateFile('2.0.0-beta.5')), s);
  assert.deepEqual([r.from, r.version, h.trial], ['2.0.0-beta.4', '2.0.0-beta.5', 0]); assert.ok(s.s.includes('Your Life Raft is testing the new version...'));
});
test('from beta.5: the state comes in a form for programs', async (t) => {
  const { h, p, give } = await open(t, { modern: true, odd: true, version: '2.0.0-beta.5' }); await p.find(); const x = await p.signIn(h.password); assert.deepEqual([x.version, x.takes, x.condition[0].text], ['2.0.0-beta.5', true, 'Mains & battery']);
  const s = steps(), r = await p.update(await give(updateFile('2.0.0-beta.6')), s); assert.equal(r.version, '2.0.0-beta.6'); assert.ok(s.s.includes('Your Life Raft is testing the new version...'));
  h.breaks = true; await assert.rejects(p.update(await give(updateFile('2.0.0-beta.7')), steps()), /did not pass/); h.cardless = true; assert.equal((await p.signIn(h.password)).takes, false); h.cardless = false;
  h.asleep = '2.0.0-beta.8'; assert.equal((await p.signIn(h.password)).asleep, '2.0.0-beta.8'); h.silent = true; await assert.rejects(p.signIn(h.password), /still starting/);
});
test('update: a version that fails its trial is reported as gone back', async (t) => { const { h, p, give } = await open(t); h.breaks = true; await p.find(); await p.signIn(h.password); await assert.rejects(p.update(await give(updateFile('2.0.0-beta.5')), steps()), (e) => /did not pass/.test(e.message) && /beta\.4/.test(e.help)); });
test('update: damaged, foreign, same and refused files never restart anything', async (t) => {
  const { h, p, give } = await open(t); await p.find(); await p.signIn(h.password);
  const bad = updateFile('2.0.0-beta.5'); bad[bad.length - 5] ^= 1; await assert.rejects(give(bad), /damaged/); await assert.rejects(give(Buffer.from('hello')), /not a Life Raft update/); await assert.rejects(give(updateFile('../x')), /not a Life Raft update/);
  await assert.rejects(p.update(await give(updateFile('2.0.0-beta.4')), steps()), /running already/);
  for (const [code, text] of [['signature', /not made for your/], ['battery', /battery/], ['other-base', /another kind of card/]]) { h.refuse = code; await assert.rejects(p.update(await give(updateFile('2.0.0-beta.5')), steps()), (e) => text.test(e.help)); }
  h.refuse = null; h.late = true; await assert.rejects(p.update(await give(updateFile('2.0.0-beta.5')), steps()), (e) => /password again/.test(e.help)); assert.ok(!h.seen.includes('POST /hub/power'));
});
test('update: an empty battery stops it before anything is sent, and a version that was left out is not called running', async (t) => {
  const { h, p, give } = await open(t, { modern: true, version: '2.0.0-beta.5', empty: true }); await p.find(); await p.signIn(h.password);
  await assert.rejects(p.update(await give(updateFile('2.0.0-beta.6')), steps()), /battery/); assert.ok(!h.seen.some((x) => /^POST \/hub/.test(x)));
  h.empty = false; h.asleep = '2.0.0-beta.6'; h.sleepy = true; await assert.rejects(p.update(await give(updateFile('2.0.0-beta.6')), steps()), (e) => /did not start/.test(e.message) && /beta\.5/.test(e.help));
});
test('the state on the Hub page of beta.5, in the hub\'s own words', () => {
  const page = (x) => `<input type="hidden" name="key" value="k"><dl class="facts"><dt>Power</dt><dd class="good">Fine</dd></dl>${x}`;
  const h = readHub(page('<div class="flash bad" role="alert"><p>After repeated interrupted starts, the hub booted the base image instead of version 2.0.0-beta.6. Restart cleanly to retry that update.</p></div><p class="fine">Running base card version <b>2.0.0-beta.1</b>.</p>'));
  assert.deepEqual([h.version, h.updated, h.asleep, h.failed, h.takes], ['2.0.0-beta.1', false, '2.0.0-beta.6', null, true]);
});
test('backup is opened again, and restore brings the old password back', async (t) => {
  const { h, p } = await open(t); await p.find(); await p.signIn(h.password); const b = await p.save(steps()); assert.equal(b.version, '2.0.0-beta.4'); assert.equal(b.vault, false); assert.ok(!JSON.stringify(b).includes(h.password));
  h.spoil = 'backup'; await assert.rejects(p.save(steps()), /does not open/); h.spoil = null; assert.equal(p.list().length, 1);
  const old = h.password; h.password = 'a newer password'; h.wifi = 'two'; await p.signIn(h.password); await assert.rejects(p.restore(b.name, 'wrong', steps()), /does not open/);
  await p.restore(b.name, old, steps()); assert.equal(h.wifi, 'one'); assert.equal(h.password, old); assert.ok(unpack(h.restored, old)); p.forget(); await assert.rejects(p.save(steps()), /Sign in first/);
});
test('the hub\'s own program', { timeout: 60000, skip: process.env.LR_RUN_WSL_INTEGRATION !== '1' && 'Opt in with LR_RUN_WSL_INTEGRATION=1 after building an isolated Pi preview' }, async (t) => {
  const port = 18700, q = spawn('wsl.exe', ['-d', 'Ubuntu', '--', 'bash', mnt(path.join(__dirname, 'real-hub.sh')), String(port), '40'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); let log = ''; q.stdout.on('data', (b) => { log += b; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-real-hub-')); t.after(() => { q.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  const p = pi({ backups: dir, incoming: dir, connect: { host: '127.0.0.1', secure: port, name: 'localhost:8443', plainOnly: true }, pause: 300, patience: 15000 });
  for (let i = 0; ; i++) { try { await p.find(); break; } catch (e) { if (q.exitCode === 3) return t.skip('the Raspberry Pi project has no program built'); if (i > 60) throw new Error('no answer: ' + log); await new Promise((r) => setTimeout(r, 400)); } }
  await assert.rejects(p.signIn('surely wrong'), /not right/);
  const h = await p.signIn('try-the-life-raft-preview'); assert.match(h.version, /^2\.0\.0-beta\.\d+$/); assert.equal(h.takes, false); assert.ok(h.condition.length > 2); console.log('# hub', h.version, h.condition.map((c) => c.what).join(', '));
  const b = await p.save(steps()); assert.equal(b.version, h.version);
});
