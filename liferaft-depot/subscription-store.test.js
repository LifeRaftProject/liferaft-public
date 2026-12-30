'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { openStore, settle } = require('./subscription-store');

const now = Date.UTC(2026, 4, 1);
const sha = data => createHash('sha256').update(data).digest('hex');
const target = { provider: 'pmtiles', edition: 'fictional-map', region: 'example-region',
  language: 'es', directory: 'https://maps.invalid/example/' };
const policy = { enabled: true, paused: false, onlineAllowed: true, cadenceMs: 3600000,
  timeoutMs: 30000, reserveBytes: 256, maxBytes: 2048, license: 'ODbL-1.0', termsHash: sha('terms') };
const env = { now, online: true, availableBytes: 4096 };
const bytes = Buffer.from('local fictional fixture');
const evidence = { ...target, source: target.directory + target.edition + '.pmtiles', version: '2026-05',
  revision: 1, download_bytes: bytes.length, media_hash: sha(bytes), indexBytes: 200,
  observedAt: now, expiresAt: now + 7200000, privateCopy: true, license: policy.license,
  termsHash: policy.termsHash, query: 'excluded-query' };
function root(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-sub-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function anchor(store) {
  const result = store.save(store.propose());
  assert.equal(result.state, 'settled');
  store.confirm(result.candidate);
  return result.candidate;
}
function configured(dir) {
  const s = openStore(dir, target, null);
  s.planner.configure(policy, now);
  return s;
}
function fault(method, replacement, action) {
  const original = fs[method];
  fs[method] = (...args) => replacement(original, ...args);
  try { return action(); } finally { fs[method] = original; }
}
const slot = (dir, n) => path.join(dir, 'snapshot-' + (n % 2));

test('owner policy and retry history survive restart without activation or guest sharing', t => {
  const dir = root(t);
  const s = configured(dir);
  s.planner.plan(env, null);
  s.planner.plan({ ...env, now: now + 300000 }, null);
  const pin = anchor(s);
  const next = openStore(dir, target, pin);
  assert.equal(next.history.failures, 2);
  assert.equal(next.history.nextCheckAt, now + 900000);
  assert.deepEqual(next.history.policy, policy);
  assert.equal(next.planner.snapshot().state, 'off');
  assert.equal(next.planner.snapshot().guestPublish, false);
  assert.throws(() => next.planner.configure(policy, now), /clock/);
  assert.equal(fs.statSync(slot(dir, 1)).mode & 0o777, 0o600);
});

test('pending proofs never resume and a confirmed copy needs independent local readback', async t => {
  const dir = root(t);
  const s = configured(dir);
  const { pending } = s.planner.plan(env, evidence);
  const initial = anchor(s);
  const restart = openStore(dir, target, initial);
  assert.equal(restart.planner.snapshot().pending, null);
  assert.equal(restart.history.nextCheckAt, null);
  const proof = await s.planner.verify(pending, [bytes]);
  s.planner.finish(pending, now + 1, { proof, indexedDigest: sha(bytes), readbackDigest: sha(bytes),
    privateCopy: true, currentTermsHash: policy.termsHash, license: policy.license });
  const pin = anchor(s);
  assert.throws(() => openStore(dir, target, pin), /readback/);
  assert.throws(() => openStore(dir, target, pin, () => false), /readback/);
  const reopened = openStore(dir, target, pin, item => item.media_hash === sha(bytes));
  assert.deepEqual(reopened.planner.snapshot().current, s.planner.snapshot().current);
  assert.equal(reopened.planner.snapshot().state, 'off');
  const data = fs.readFileSync(slot(dir, 2), 'utf8');
  assert.doesNotMatch(data, /https|example-region|fictional-map|excluded-query|pending|proof|local fictional/);
  assert.equal(sha(data), pin.sha256);
  assert.equal(data, JSON.stringify(JSON.parse(data)) + '\n');
});

test('revision conflicts and independent anchoring stop competing writers', t => {
  const dir = root(t);
  const s = configured(dir);
  const p = anchor(s);
  const competing = openStore(dir, target, p);
  const next = s.save(s.propose());
  assert.throws(() => s.save(s.propose()), /confirmation/);
  assert.throws(() => s.confirm(p), /pin/);
  assert.throws(() => competing.save(competing.propose()), /revision-conflict/);
  assert.throws(() => openStore(dir, target, null), /revision-conflict/);
  assert.throws(() => openStore(dir, { ...target, language: 'en' }, p), /pin/);
  s.confirm(next.candidate);
  for (let i = 0; i < 10; i++) anchor(s);
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.throws(() => competing.save(competing.propose()), /untrusted/);
});

test('exclusive lock and abandoned temporary file fail closed', t => {
  const dir = root(t);
  const s = configured(dir);
  const lock = path.join(dir, 'writer.lock');
  fs.mkdirSync(lock);
  assert.throws(() => s.save(s.propose()), /busy/);
  assert.throws(() => openStore(dir, target, null), /busy/);
  fs.rmdirSync(lock);
  const temp = path.join(dir, 'writing.tmp');
  fs.writeFileSync(temp, 'preserve');
  assert.throws(() => s.save(s.propose()), /EEXIST/);
  assert.equal(fs.readFileSync(temp, 'utf8'), 'preserve');
});

test('pre-rename errors preserve old pin, clean temporary bytes and support short writes', t => {
  const dir = root(t);
  const s = configured(dir);
  const p = anchor(s);
  for (const method of ['fsyncSync', 'renameSync', 'writeSync']) {
    assert.throws(() => fault(method, () => { throw Error('interrupted'); }, () => s.save(s.propose())), /interrupted/);
    assert.deepEqual(fs.readdirSync(dir), ['snapshot-1']);
    assert.equal(openStore(dir, target, p).history.policy.enabled, true);
  }
  assert.throws(() => fault('writeSync', () => 0, () => s.save(s.propose())), /write-no-progress/);
  const result = fault('writeSync', (write, fd, data, offset, length, position) =>
    write(fd, data, offset, Math.min(length, 9), position), () => s.save(s.propose()));
  assert.equal(result.state, 'settled');
});

test('directory sync failure leaves previous confirmed state readable until explicit reconciliation', t => {
  const dir = root(t);
  const s = configured(dir);
  const p = anchor(s);
  s.planner.configure({ ...policy, paused: true }, now + 1);
  const result = fault('fsyncSync', (sync, fd) => {
    if (fs.fstatSync(fd).isDirectory()) throw Error('directory settlement');
    sync(fd);
  }, () => s.save(s.propose()));
  assert.equal(result.state, 'uncertain');
  assert.deepEqual(result.confirmed, p);
  const old = openStore(dir, target, p);
  assert.equal(old.history.policy.paused, false);
  assert.equal(old.planner.snapshot().state, 'off');
  assert.throws(() => old.save(old.propose()), /conflict/);
  assert.throws(() => s.save(s.propose()), /confirmation/);
  const candidate = result.candidate;
  assert.throws(() => settle(dir, target, p, { ...candidate, sha256: sha('other') }), /untrusted/);
  assert.equal(settle(dir, target, p, candidate).state, 'settled');
  assert.equal(openStore(dir, target, candidate).history.policy.paused, true);
});

test('initial post-rename read failure can be settled after restart by exact operation pin', t => {
  const dir = root(t);
  const s = configured(dir);
  const result = fault('readSync', () => { throw Error('read'); }, () => s.save(s.propose()));
  assert.equal(result.state, 'uncertain');
  assert.equal(result.confirmed, null);
  assert.throws(() => openStore(dir, target, null), /conflict/);
  const receipt = settle(dir, target, null, result.candidate);
  assert.equal(openStore(dir, target, receipt.candidate).planner.snapshot().state, 'off');
});

test('unsafe roots, symlinks, hard links, oversized and noncanonical state fail closed', t => {
  const dir = root(t);
  const p = anchor(configured(dir));
  const file = slot(dir, 1);
  const original = fs.readFileSync(file);
  const alias = path.join(dir, 'alias');
  fs.chmodSync(dir, 0o755);
  assert.throws(() => openStore(dir, target, p), /unsafe/);
  fs.chmodSync(dir, 0o700);
  fs.chmodSync(file, 0o644);
  assert.throws(() => openStore(dir, target, p), /unsafe/);
  fs.chmodSync(file, 0o600);
  fs.linkSync(file, alias);
  assert.throws(() => openStore(dir, target, p), /unsafe/);
  fs.unlinkSync(file);
  fs.symlinkSync(alias, file);
  assert.throws(() => openStore(dir, target, p), /unsafe/);
  fs.unlinkSync(file);
  fs.renameSync(alias, file);
  for (const altered of [original + ' ', '{}', original.toString().replace('"failures":0', '"failures":0,"x":1')]) {
    fs.writeFileSync(file, altered);
    assert.throws(() => openStore(dir, target, p), /untrusted/);
    assert.throws(() => openStore(dir, target, { ...p, sha256: sha(altered) }));
  }
  fs.writeFileSync(file, Buffer.alloc(8193));
  assert.throws(() => openStore(dir, target, p), /unsafe/);
});

test('separate Node process sees retry history but starts disabled', t => {
  const dir = root(t);
  const s = configured(dir);
  s.planner.plan(env, null);
  const pin = anchor(s);
  const script = `
    const { openStore } = require('./subscription-store');
    const { dir, target, pin } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    const s = openStore(dir, target, pin);
    console.log(JSON.stringify([s.history.nextCheckAt, s.planner.snapshot().state,
      s.planner.snapshot().guestPublish, s.planner.snapshot().policy.onlineAllowed]));
  `;
  const result = require('node:child_process').spawnSync(process.execPath, ['-e', script], {
    cwd: __dirname, input: JSON.stringify({ dir, target, pin }), encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [now + 300000, 'off', false, false]);
});

test('reusing a slot during a failed third write retains the latest confirmed copy', t => {
  const dir = root(t);
  const s = configured(dir);
  const first = anchor(s);
  s.planner.plan(env, null);
  const latest = anchor(s);
  const before = fs.readFileSync(slot(dir, latest.revision));
  s.planner.configure({ ...policy, enabled: false }, now + 1);
  const result = fault('fsyncSync', (sync, fd) => {
    if (fs.fstatSync(fd).isDirectory()) throw Error('directory settlement');
    sync(fd);
  }, () => s.save(s.propose()));
  assert.equal(result.state, 'uncertain');
  assert.deepEqual(result.confirmed, latest);
  assert.deepEqual(fs.readFileSync(slot(dir, 2)), before);
  assert.equal(openStore(dir, target, latest).history.failures, 1);
  assert.throws(() => openStore(dir, target, first), /untrusted/);
  const settled = settle(dir, target, latest, result.candidate);
  assert.equal(openStore(dir, target, settled.candidate).history.policy.enabled, false);
});

test('pending operation can be pinned before rename and settled without a returned receipt', t => {
  const dir = root(t);
  const s = configured(dir);
  const previous = anchor(s);
  const proposed = s.propose();
  s.planner.plan(env, null);
  assert.throws(() => s.save(proposed), /proposal-changed/);
  const actual = s.propose();
  s.save(actual);
  const recovered = settle(dir, target, previous, actual);
  assert.deepEqual(recovered.candidate, actual);
  assert.equal(openStore(dir, target, actual).history.failures, 1);
});

for (const variant of ['missing', 'null', 'revision', 'digest', 'resource', 'extra']) {
  test('reject ' + variant + ' proposal before touching either slot', t => {
    const dir = root(t);
    const s = configured(dir);
    anchor(s);
    anchor(s);
    const before = [1, 2].map(n => fs.readFileSync(slot(dir, n)));
    const p = s.propose();
    const bad = { null: null, revision: { ...p, revision: p.revision + 1 },
      digest: { ...p, sha256: sha('changed') }, resource: { ...p, id: sha('other') },
      extra: { ...p, approved: true } };
    assert.throws(() => variant === 'missing' ? s.save() : s.save(bad[variant]), /proposal|pin/);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['snapshot-0', 'snapshot-1']);
    assert.deepEqual([1, 2].map(n => fs.readFileSync(slot(dir, n))), before);
    assert.deepEqual(s.propose(), p);
  });
}
