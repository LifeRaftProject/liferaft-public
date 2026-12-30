'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { session, MAX_CHUNK } = require('./transfer');
const manifest = require('../liferaft-shared/fixtures/examples')['content-manifest.json'].good[0];
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const bytes = Buffer.alloc(2 * MAX_CHUNK + 13, 12);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depot-finish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (payload, ext) => path.join(dir, hash(payload) + ext);
  function options(payload = bytes, revision = 2) {
    const entry = { manifest: { ...manifest, version: revision + '.0.0' }, category: 'maps',
      priority: 0, storage: 'disk', source: 'Example', languages: ['en'], region: 'Example',
      license: 'CC0-1.0', rights: 'redistributable', download_bytes: payload.length,
      installed_bytes: 2100, media_hash: hash(payload) };
    const catalogBytes = Buffer.from(JSON.stringify({ schema: 'liferaft.depot-catalog/1',
      revision, created: '2026-04-01', entries: [entry] }));
    return { catalogBytes, signature: crypto.sign(null, catalogBytes, privateKey),
      trustedKey: publicKey, minimumRevision: revision, id: manifest.id,
      approvedIds: [manifest.id], availableBytes: payload.length };
  }
  return { dir, file, options };
}
async function stream(s, payload = bytes) {
  const parts = [];
  for (let at = 0; at < payload.length; at += MAX_CHUNK) parts.push(payload.subarray(at, at + MAX_CHUNK));
  for await (const chunk of Readable.from(parts)) s.append(s.status().received, chunk);
}
const guard = (authorize = () => true, controller = new AbortController()) =>
  ({ signal: controller.signal, authorize });

for (const reason of ['cancelled', 'expired']) {
  test(reason + ' during readback keeps the previous archive and requires fresh review', async t => {
    const { dir, file, options } = fixture(t);
    const old = Buffer.from('prior fictional edition');
    const previous = session(dir, options(old, 1));
    await stream(previous, old);
    await previous.finish();
    let time = 10;
    const controller = new AbortController();
    const s = session(dir, { ...options(), finishGuard: guard(() => time < 11, controller) });
    await stream(s);
    const finishing = s.finish();
    // The real stream is awaiting its first read. No sleeps or fake hash.
    if (reason === 'cancelled') controller.abort();
    else time = 11;
    await assert.rejects(finishing, reason === 'cancelled' ? /cancelled/ : /approval/);
    time = 10;
    await assert.rejects(s.finish(), /approval|cancelled/);
    assert.deepEqual(fs.readFileSync(file(old, '.lrpack')), old);
    assert.equal(fs.existsSync(file(bytes, '.lrpack')), false);
    assert.equal(fs.statSync(file(bytes, '.part')).size, bytes.length);
    const reviewed = session(dir, { ...options(), finishGuard: guard() });
    assert.equal(reviewed.status().state, 'staging');
    assert.equal((await reviewed.finish()).state, 'verified');
    assert.deepEqual(fs.readFileSync(file(bytes, '.lrpack')), bytes);
  });
}

test('existing private archive must not yield a fresh verified receipt after revocation', async t => {
  const { dir, file, options } = fixture(t);
  const s = session(dir, options());
  await stream(s);
  await s.finish();
  let live = true;
  const again = session(dir, { ...options(), finishGuard: guard(() => live) });
  const checking = again.finish();
  live = false;
  await assert.rejects(checking, /approval/);
  assert.deepEqual(fs.readFileSync(file(bytes, '.lrpack')), bytes);
});

test('guard binds exact signed edition and checks cancellation inside final owner decision', async t => {
  const { dir, options, file } = fixture(t);
  const controller = new AbortController();
  const config = options();
  const seen = [];
  const finishGuard = guard(scope => {
    seen.push(scope);
    if (seen.length === 2) controller.abort();
    return true;
  }, controller);
  const s = session(dir, { ...config, finishGuard });
  await stream(s);
  await assert.rejects(s.finish(), /cancelled/);
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1]);
  assert.ok(Object.isFrozen(seen[0]));
  assert.deepEqual(seen[0], { id: manifest.id, revision: 2, version: '2.0.0',
    catalog: hash(config.catalogBytes), digest: hash(bytes), bytes: bytes.length });
  assert.equal(fs.existsSync(file(bytes, '.lrpack')), false);
});

test('malformed guards cannot silently select legacy approval', t => {
  const { dir, options } = fixture(t);
  for (const finishGuard of [undefined, null, {}, { signal: {}, authorize: () => true }, { authorize: true }])
    assert.throws(() => session(dir, { ...options(), finishGuard }), /finish-guard/);
});

test('only synchronous true authorizes promotion, with no disclosure of callback errors', async t => {
  const { dir, options, file } = fixture(t);
  const legacy = session(dir, options());
  await stream(legacy);
  for (const decision of [() => 1, async () => true, () => { throw Error('fixture detail'); }]) {
    const s = session(dir, { ...options(), finishGuard: guard(decision) });
    await assert.rejects(s.finish(), { message: 'approval' });
    assert.equal(fs.existsSync(file(bytes, '.lrpack')), false);
  }
});

test('reopened complete prefix is always rehashed and never replaces an older digest on failure', async t => {
  const { dir, file, options } = fixture(t);
  const old = Buffer.from('previous');
  const s = session(dir, options(old, 1));
  await stream(s, old);
  await s.finish();
  const resumed = session(dir, { ...options(), finishGuard: guard() });
  await stream(resumed, Buffer.alloc(bytes.length, 3));
  await assert.rejects(resumed.finish(), /integrity/);
  assert.deepEqual(fs.readFileSync(file(old, '.lrpack')), old);
  assert.equal(fs.existsSync(file(bytes, '.lrpack')), false);
});

test('process exit during verification leaves only the prefix for a new owner decision', async t => {
  const { dir, options, file } = fixture(t);
  const config = options();
  const staged = session(dir, { ...config, finishGuard: guard() });
  await stream(staged);
  const script = `
    const { session } = require('./transfer');
    const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    const s = session(input.dir, { ...input.config,
      catalogBytes: Buffer.from(input.config.catalogBytes), signature: Buffer.from(input.config.signature),
      finishGuard: { signal: new AbortController().signal, authorize: () => true } });
    s.finish();
    process.exit(73);
  `;
  const child = require('node:child_process').spawnSync(process.execPath, ['-e', script], {
    cwd: __dirname, encoding: 'utf8', input: JSON.stringify({ dir,
      config: { ...config, trustedKey: publicKey.export({ format: 'pem', type: 'spki' }) } })
  });
  assert.equal(child.status, 73, child.stderr);
  assert.equal(fs.existsSync(file(bytes, '.lrpack')), false);
  const unavailable = session(dir, { ...config, finishGuard: guard(() => false) });
  await assert.rejects(unavailable.finish(), /approval/);
  assert.equal(fs.statSync(file(bytes, '.part')).size, bytes.length);
  const reviewed = session(dir, { ...config, finishGuard: guard() });
  assert.equal((await reviewed.finish()).hash, hash(bytes));
});
