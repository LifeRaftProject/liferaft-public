'use strict';

// Acceptance harness only. No source URLs, timers, runtime exports or reader changes.
// The signed fixture describes eligible content. The local store stays private.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { readCatalog } = require('./catalog');
const { MAX_CHUNK, session } = require('./transfer');

const manifest = require('../liferaft-shared/fixtures/examples')['content-manifest.json'].good[0];
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const payload = Buffer.alloc(MAX_CHUNK * 2 + 13, 7);
const archive = Buffer.from('previous fictional archive');
const reserve = 16384;
const workspace = 2100;
const maximum = 4 * MAX_CHUNK;
const owner = Object.freeze({});
function check(ok, reason) {
  if (!ok) throw Error(reason);
}

function registry(items, revision = 4) {
  const entries = items.map(({ id, bytes, changes }) => ({
    manifest: { ...manifest, id }, category: 'maps', priority: 0, storage: 'disk',
    license: 'CC0-1.0', rights: 'redistributable', source: 'Fictional cooperative',
    languages: ['es'], region: 'example', installed_bytes: workspace,
    download_bytes: bytes.length, media_hash: sha(bytes), ...changes
  }));
  const catalogBytes = Buffer.from(JSON.stringify({ schema: 'liferaft.depot-catalog/1',
    created: '2026-05-01', revision, entries }));
  return { catalogBytes, signature: crypto.sign(null, catalogBytes, privateKey) };
}
const rows = [{ id: 'old', bytes: archive }, { id: 'map', bytes: payload },
  { id: 'extra', bytes: Buffer.from('another fictional item') }];
const signed = registry(rows);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { root, available: () => 10 * maximum, authorized: grant => grant === owner };
  const stored = bytes => path.join(root, sha(bytes) + '.lrpack');
  const part = bytes => path.join(root, sha(bytes) + '.part');
  return { options, stored, part };
}

// Fixture transport emits offset-tagged chunks. A resumed stream gets only
// the exact requested suffix. Tests can interrupt between yields.
async function* stream(bytes, start = 0) {
  for (let offset = start; offset < bytes.length; offset += MAX_CHUNK)
    yield { offset, data: bytes.subarray(offset, offset + MAX_CHUNK) };
}

function queue(options, input = signed) {
  const { root } = options;
  const pinned = { catalogBytes: Buffer.from(input.catalogBytes), signature: Buffer.from(input.signature),
    trustedKey: publicKey, minimumRevision: 4 };
  const catalog = readCatalog(pinned.catalogBytes, pinned.signature, publicKey, pinned);
  check(catalog.entries.length <= 8, 'registry-limit');
  const ready = [];
  let active = null, lastFailure = null;

  function select(grant, id, expectedHash) {
    const entry = catalog.entries.find(e => e.manifest.id === id);
    check(entry && entry.media_hash === expectedHash && entry.source === 'Fictional cooperative' &&
      entry.license === 'CC0-1.0' && entry.rights === 'redistributable' && entry.storage === 'disk' &&
      entry.download_bytes > 0 && entry.download_bytes <= maximum, 'source');
    const scope = Object.freeze({ id, revision: catalog.revision, catalog: sha(pinned.catalogBytes),
      bytes: entry.download_bytes, digest: expectedHash, version: entry.manifest.version });
    const allowed = () => options.authorized(grant, scope) === true;
    check(allowed(), 'owner');
    check(ready.length + Number(!!active) < 2, 'queue-full');
    check(active?.digest !== expectedHash && !ready.some(j => j.digest === expectedHash), 'duplicate');
    const controller = new AbortController();
    const transfer = session(root, { ...pinned, id, approvedIds: [id], availableBytes: maximum,
      finishGuard: { signal: controller.signal, authorize: checked =>
        Object.keys(scope).every(key => checked[key] === scope[key]) && allowed() } });
    let state = 'queued';
    const job = { digest: expectedHash };
    function cancel() {
      check(allowed(), 'owner');
      if (state === 'queued') ready.splice(ready.indexOf(job), 1);
      else if (state !== 'streaming' &&
        !(state === 'verifying' && transfer.status().state === 'staging')) return false;
      controller.abort();
      state = 'cancelled';
      return true;
    }
    function guard() {
      check(state !== 'cancelled', 'cancelled');
      check(allowed(), 'owner');
      const { total, received } = transfer.status();
      const free = options.available();
      const required = total - received + entry.installed_bytes + reserve;
      check(Number.isSafeInteger(free) && Number.isSafeInteger(required) && free >= required, 'space');
    }
    async function run(source) {
      check(!active && ready[0] === job, 'not-next');
      active = ready.shift();
      state = 'streaming';
      try {
        guard();
        const { received, total } = transfer.status();
        if (received < total) {
          for await (const { offset, data } of source(received)) {
            guard();
            check(offset === transfer.status().received, 'offset');
            transfer.append(offset, data);
          }
        }
        guard();
        check(transfer.status().received === total, 'incomplete');
        // The actual session rereads and hashes the complete private .part
        // before a final synchronous decision and private rename.
        state = 'verifying';
        const finishing = transfer.finish();
        options.verifying?.();
        const result = await finishing;
        check(result.state === 'verified' && result.hash === expectedHash, 'integrity');
        state = allowed() ? 'verified-private' : 'held-private';
      } catch (error) {
        state = state === 'cancelled' ? state : 'stopped';
        if (state === 'stopped') lastFailure = job;
        throw error;
      } finally { active = null; }
    }
    function discardPartial(freshGrant) {
      check(state === 'stopped' && lastFailure === job && !active && !ready.length &&
        options.authorized(freshGrant, scope) === true, 'approval');
      transfer.discard(true);
      state = 'discarded';
    }
    lastFailure = null;
    ready.push(job);
    return { run, cancel, discardPartial, status: () => ({ state, received: transfer.status().received }) };
  }
  return { select };
}

test('bounded signed registry and explicit owner selection precede any stream', t => {
  const { options } = fixture(t);
  const bad = { ...signed, signature: Buffer.alloc(64) };
  assert.throws(() => queue(options, bad), /signature/);
  assert.throws(() => queue(options, registry(rows, 3)), /catalog/);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 'sample-' + i, bytes: payload }));
  assert.throws(() => queue(options, registry(many)), /registry-limit/);
  for (const changes of [{ rights: 'review-required' }, { source: 'Other' },
    { license: 'unknown' }, { download_bytes: maximum + 1 }]) {
    const q = queue(options, registry([{ ...rows[1], changes }]));
    assert.throws(() => q.select(owner, 'map', sha(payload)), /source/);
  }
  const q = queue(options);
  assert.throws(() => q.select({}, 'map', sha(payload)), /owner/);
  assert.throws(() => q.select(owner, 'map', sha(archive)), /source/);
  assert.deepEqual(fs.readdirSync(options.root), []);
});

test('manual FIFO admission, duplicate suppression and queued cancellation', async t => {
  const { options, stored } = fixture(t);
  const q = queue(options);
  const a = q.select(owner, 'old', sha(archive));
  assert.throws(() => q.select(owner, 'old', sha(archive)), /duplicate/);
  const b = q.select(owner, 'map', sha(payload));
  assert.throws(() => q.select(owner, 'extra', sha(rows[2].bytes)), /queue-full/);
  await assert.rejects(b.run(() => stream(payload)), /not-next/);
  assert.equal(a.cancel(), true);
  assert.equal(a.cancel(), false);
  assert.equal(b.status().state, 'queued');
  await b.run(offset => stream(payload, offset));
  assert.equal(b.status().state, 'verified-private');
  assert.deepEqual(fs.readFileSync(stored(payload)), payload);
  assert.equal(fs.existsSync(stored(archive)), false);
});

test('cancel mid-stream, reopen at exact offset only on a fresh owner selection', async t => {
  const { options, stored, part } = fixture(t);
  const a = queue(options).select(owner, 'map', sha(payload));
  await assert.rejects(a.run(async function* () {
    yield { offset: 0, data: payload.subarray(0, MAX_CHUNK) };
    assert.equal(a.cancel(), true);
    yield { offset: MAX_CHUNK, data: payload.subarray(MAX_CHUNK, MAX_CHUNK * 2) };
  }), /cancelled/);
  assert.deepEqual(a.status(), { state: 'cancelled', received: MAX_CHUNK });
  assert.equal(fs.existsSync(stored(payload)), false);
  assert.equal(fs.statSync(part(payload)).size, MAX_CHUNK);
  await assert.rejects(a.run(() => stream(payload)), /not-next/);
  const b = queue(options).select(owner, 'map', sha(payload));
  await b.run(offset => {
    assert.equal(offset, MAX_CHUNK);
    return stream(payload, offset);
  });
  assert.equal(fs.existsSync(part(payload)), false);
  assert.deepEqual(fs.readFileSync(stored(payload)), payload);
});

test('live free space accounts for remaining bytes, installation workspace and reserve', async t => {
  const { options, part } = fixture(t);
  const needed = payload.length + workspace + reserve;
  let free = needed;
  options.available = () => free;
  const q = queue(options);
  const a = q.select(owner, 'map', sha(payload));
  await assert.rejects(a.run(async function* () {
    yield { offset: 0, data: payload.subarray(0, MAX_CHUNK) };
    free -= MAX_CHUNK + 1;
    yield* stream(payload, MAX_CHUNK);
  }), /space/);
  assert.equal(fs.statSync(part(payload)).size, MAX_CHUNK);
  free++;
  const b = q.select(owner, 'map', sha(payload));
  await b.run(offset => stream(payload, offset));
  assert.equal(b.status().state, 'verified-private');
});

test('tampered prefix fails full checksum, retains last good, explicit discard then retry', async t => {
  const { options, part, stored } = fixture(t);
  const previous = registry([{ id: 'map', bytes: archive,
    changes: { manifest: { ...manifest, id: 'map', version: '0.9.0' } } }]);
  await queue(options, previous).select(owner, 'map', sha(archive)).run(() => stream(archive));
  const q = queue(options, registry(rows, 5));
  const a = q.select(owner, 'map', sha(payload));
  await assert.rejects(a.run(async function* () {
    yield { offset: 0, data: Buffer.alloc(64, 1) };
  }), /incomplete/);
  const b = q.select(owner, 'map', sha(payload));
  await assert.rejects(b.run(offset => stream(payload, offset)), /integrity/);
  assert.equal(fs.existsSync(stored(payload)), false);
  assert.equal(fs.statSync(part(payload)).size, payload.length);
  assert.deepEqual(fs.readFileSync(stored(archive)), archive);
  assert.throws(() => a.discardPartial(owner), /approval/);
  assert.throws(() => b.discardPartial({}), /approval/);
  b.discardPartial(owner);
  const c = q.select(owner, 'map', sha(payload));
  await c.run(offset => stream(payload, offset));
  assert.deepEqual(fs.readFileSync(stored(payload)), payload);
  assert.deepEqual(fs.readFileSync(stored(archive)), archive);
});

test('loss of authority between yields stops further writes', async t => {
  const { options, part, stored } = fixture(t);
  let live = true;
  options.authorized = grant => live && grant === owner;
  const a = queue(options).select(owner, 'map', sha(payload));
  await assert.rejects(a.run(async function* () {
    yield { offset: 0, data: payload.subarray(0, MAX_CHUNK) };
    live = false;
    yield* stream(payload, MAX_CHUNK);
  }), /owner/);
  assert.equal(fs.statSync(part(payload)).size, MAX_CHUNK);
  assert.equal(fs.existsSync(stored(payload)), false);
});

test('bad offsets, overlong chunks and unknown space never start a private copy', async t => {
  const { options } = fixture(t);
  for (const [offset, data, free, reason] of [[1, payload.subarray(0, 2), maximum, /offset/],
    [0, payload, maximum, /chunk/], [0, payload, null, /space/]]) {
    options.available = () => free;
    const a = queue(options).select(owner, 'map', sha(payload));
    await assert.rejects(a.run(async function* () { yield { offset, data }; }), reason);
    assert.deepEqual(fs.readdirSync(options.root), []);
  }
});

for (const action of ['cancel', 'revoke']) {
  test(action + ' during verification keeps private bytes pending fresh review', async t => {
    const { options, stored, part } = fixture(t);
    const q = queue(options);
    const a = q.select(owner, 'map', sha(payload));
    let live = true;
    options.authorized = grant => live && grant === owner;
    options.verifying = () => {
      assert.equal(a.status().state, 'verifying');
      if (action === 'cancel') assert.equal(a.cancel(), true);
      else live = false;
    };
    await assert.rejects(a.run(offset => stream(payload, offset)), action === 'cancel' ? /cancelled/ : /approval/);
    assert.equal(a.status().state, action === 'cancel' ? 'cancelled' : 'stopped');
    assert.equal(fs.existsSync(stored(payload)), false);
    assert.equal(fs.statSync(part(payload)).size, payload.length);
    live = true;
    delete options.verifying;
    const retry = q.select(owner, 'map', sha(payload));
    await retry.run(() => assert.fail('do not request the complete payload again'));
    assert.equal(retry.status().state, 'verified-private');
    assert.equal(retry.cancel(), false);
    assert.deepEqual(fs.readFileSync(stored(payload)), payload);
  });
}

test('approval for one catalog revision does not authorize a replacement with the same ID', async t => {
  const { options, stored } = fixture(t);
  const reviewed = registry([rows[1]]);
  const approvedHash = sha(reviewed.catalogBytes);
  options.authorized = (grant, scope) => grant === owner && scope.id === 'map' &&
    scope.catalog === approvedHash && scope.revision === 4 &&
    scope.digest === sha(payload) && scope.bytes === payload.length;
  const newer = registry([{ id: 'map', bytes: archive }], 5);
  assert.throws(() => queue(options, newer).select(owner, 'map', sha(archive)), /owner/);
  const a = queue(options, reviewed).select(owner, 'map', sha(payload));
  reviewed.catalogBytes.fill(0);
  await a.run(offset => stream(payload, offset));
  assert.deepEqual(fs.readFileSync(stored(payload)), payload);
});

test('cancelling after the last chunk leaves a complete unverified part until owner retry', async t => {
  const { options, part, stored } = fixture(t);
  const q = queue(options);
  const a = q.select(owner, 'map', sha(payload));
  await assert.rejects(a.run(async function* () {
    yield* stream(payload);
    assert.equal(a.cancel(), true);
  }), /cancelled/);
  assert.equal(fs.statSync(part(payload)).size, payload.length);
  assert.equal(fs.existsSync(stored(payload)), false);
  const b = q.select(owner, 'map', sha(payload));
  await b.run(() => assert.fail('complete prefix must not request additional data'));
  assert.equal(b.status().state, 'verified-private');
  assert.deepEqual(fs.readFileSync(stored(payload)), payload);
});
