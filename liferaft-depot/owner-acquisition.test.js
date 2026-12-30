'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalize } = require('./provider-registry');
const { acquisition } = require('./owner-acquisition');
const { MAX_CHUNK } = require('./transfer');

const manifest = require('../liferaft-shared/fixtures/examples')['content-manifest.json'].good[0];
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const bytes = Buffer.alloc(MAX_CHUNK + 17, 11);
const owner = Object.freeze({});
const now = Date.UTC(2026, 1, 1);

function fixture(t, provider = 'protomaps') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'private-acquisition-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const labels = { provider, title: 'Example', subject: 'Science', languages: ['es'],
    region: 'example', license: 'CC0-1.0' };
  const filename = 'example_es_2026-01.zim';
  const row = provider === 'kiwix' ? { ...labels, links: [{ type: 'application/x-zim',
    href: 'https://lb.download.kiwix.org/zim/example/' + filename,
    rel: 'http://opds-spec.org/acquisition/open-access', length: String(bytes.length) }],
    checksum: sha(bytes) + '  ' + filename } :
    { ...labels, edition: 'example-area', version: '2026-01', bytes: bytes.length, sha256: sha(bytes) };
  const entry = { manifest, category: 'knowledge', priority: 0, license: row.license,
    rights: 'redistributable', storage: 'disk', source: 'Fictional source', languages: row.languages,
    region: row.region, download_bytes: bytes.length, installed_bytes: 2100, media_hash: sha(bytes) };
  const catalogBytes = Buffer.from(JSON.stringify({ schema: 'liferaft.depot-catalog/1',
    revision: 4, created: '2026-01-01', entries: [entry] }));
  const review = { catalog: sha(catalogBytes), card: sha(JSON.stringify(normalize(row))),
    termsHash: sha('reviewed terms'), privateCopy: true, id: manifest.id, language: 'es',
    expiresAt: now + 60000, reserveBytes: 2048, maxBytes: bytes.length };
  const inputs = { root, row, review, grant: owner, clock: () => now,
    trustedKey: publicKey, minimumRevision: 4, catalogBytes,
    signature: crypto.sign(null, catalogBytes, privateKey),
    availableBytes: () => bytes.length + 2100 + 2048 };
  const ranges = [];
  function readRange(scope, offset, length, signal) {
    assert.equal(signal.aborted, false);
    assert.equal(scope.digest, sha(bytes));
    assert.ok(length <= MAX_CHUNK);
    ranges.push(offset);
    return { offset, data: bytes.subarray(offset, offset + length) };
  }
  function authorize(grant, scope, action) {
    return grant === owner && scope.catalog === review.catalog && scope.card === review.card &&
      scope.termsHash === review.termsHash && action !== 'discard';
  }
  function open(overrides = {}) {
    return acquisition({ ...inputs, revoked: new AbortController().signal, authorize, readRange, ...overrides });
  }
  return { inputs, open, ranges, readRange, authorize, part: path.join(root, sha(bytes) + '.part'),
    done: path.join(root, sha(bytes) + '.lrpack') };
}

for (const provider of ['kiwix', 'protomaps']) {
  test(provider + ' exact reviewed selection streams once into private storage', async t => {
    const f = fixture(t, provider);
    const a = f.open();
    assert.deepEqual(f.ranges, []);
    const result = await a.run();
    assert.deepEqual(f.ranges, [0, MAX_CHUNK]);
    assert.equal(result.state, 'verified-private');
    assert.equal(result.readerActive || result.guestPublish, false);
    assert.deepEqual(fs.readFileSync(f.done), bytes);
    await assert.rejects(a.run(), /new-approval/);
    await assert.rejects(f.open({ authorize: () => true }).discard(), /verified-store/);
    assert.deepEqual(fs.readFileSync(f.done), bytes);
  });
}

test('bad signature, review drift, wrong rights or unselected metadata never open a source', async t => {
  const { inputs: i, open, ranges } = fixture(t);
  for (const patch of [{ signature: Buffer.alloc(64) }, { minimumRevision: 5 },
    { review: { ...i.review, privateCopy: false } }, { review: { ...i.review, maxBytes: 1 } },
    { row: { ...i.row, edition: 'other' } }, { row: { ...i.row, version: 'latest' } },
    { row: { ...i.row, license: 'unknown' } }, { row: { ...i.row, provider: 'geofabrik' } }])
    assert.throws(() => open(patch));
  await assert.rejects(open({ grant: {} }).run(), /revoked/);
  await assert.rejects(open({ authorize: async () => true }).run(), /revoked/);
  assert.deepEqual(ranges, []);
});

for (const blocked of ['source', 'append', 'finish']) {
  test('denial at ' + blocked + ' permanently stops this exact attempt', async t => {
    const f = fixture(t);
    let live = false;
    const a = f.open({ authorize: (grant, scope, action) =>
      f.authorize(grant, scope, action) && (live || action !== blocked) });
    await assert.rejects(a.run(), /revoked/);
    live = true;
    await assert.rejects(a.run(), /new-approval/);
    await assert.rejects(a.discard(), /new-approval/);
    assert.equal(f.ranges.length, { source: 0, append: 1, finish: 2 }[blocked]);
    assert.equal(fs.existsSync(f.part), blocked === 'finish');
    assert.equal(fs.existsSync(f.done), false);
  });
}

test('revocation during unresolved range aborts reader and ignores late bytes', async t => {
  const f = fixture(t);
  const revoke = new AbortController();
  const started = Promise.withResolvers();
  const late = Promise.withResolvers();
  const a = f.open({ revoked: revoke.signal, readRange(scope, offset, length, signal) {
    started.resolve(signal);
    return late.promise;
  } });
  const running = a.run();
  const signal = await started.promise;
  await assert.rejects(f.open({ authorize: () => true }).discard(), /busy/);
  revoke.abort();
  await assert.rejects(running, /revoked/);
  assert.equal(signal.aborted, true);
  late.resolve({ offset: 0, data: bytes.subarray(0, MAX_CHUNK) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fs.existsSync(f.part), false);
  assert.throws(() => f.open({ revoked: revoke.signal }), /revoked/);
});

test('cancel, deny a discard and resume only the unverified suffix with fresh review', async t => {
  const f = fixture(t);
  const a = f.open({ readRange(...args) {
    if (args[1]) a.cancel();
    return { offset: args[1], data: bytes.subarray(args[1], args[1] + args[2]) };
  } });
  await assert.rejects(a.run(), /cancelled/);
  assert.equal(fs.statSync(f.part).size, MAX_CHUNK);
  let live = false;
  const discard = f.open({ authorize: () => live });
  await assert.rejects(discard.discard(), /revoked/);
  live = true;
  await assert.rejects(discard.discard(), /new-approval/);
  assert.equal(fs.statSync(f.part).size, MAX_CHUNK);
  await f.open().run();
  assert.deepEqual(f.ranges, [MAX_CHUNK]);
  assert.deepEqual(fs.readFileSync(f.done), bytes);
});

test('corrupt prefix held, separately authorized cleanup cannot remove a completed archive', async t => {
  const f = fixture(t);
  const a = f.open({ readRange: (_, offset, length) => ({ offset, data: Buffer.alloc(length) }) });
  await assert.rejects(a.run(), /integrity/);
  assert.equal(fs.existsSync(f.done), false);
  await assert.rejects(f.open().discard(), /revoked/);
  let checks = 0;
  const denied = f.open({ authorize: () => ++checks === 1 });
  await assert.rejects(denied.discard(), /revoked/);
  assert.equal(fs.existsSync(f.part), true);
  const cleared = await f.open({ authorize: (g, s, action) => g === owner && action === 'discard' }).discard();
  assert.equal(cleared.state, 'discarded');
  assert.equal(fs.existsSync(f.part), false);
});

test('expiry, bad range and lost headroom fail before append', async t => {
  for (const reason of ['expired', 'range', 'space']) {
    const f = fixture(t);
    let time = now, free = 1000000;
    const a = f.open({ clock: () => time, availableBytes: () => free, readRange(...args) {
      const r = f.readRange(...args);
      if (reason === 'expired') time = f.inputs.review.expiresAt;
      if (reason === 'range') r.offset++;
      if (reason === 'space') free = 1;
      return r;
    } });
    await assert.rejects(a.run(), new RegExp(reason));
    assert.equal(fs.existsSync(f.part), false);
  }
});

test('two adapters cannot reuse the same grant signal after a denied append', async t => {
  const f = fixture(t);
  const revoked = new AbortController().signal;
  const a = f.open({ revoked, authorize: (g, scope, action) => action !== 'append' });
  const copy = f.open({ revoked });
  await assert.rejects(a.run(), /revoked/);
  await assert.rejects(copy.run(), /new-approval/);
  assert.equal(fs.existsSync(f.part), false);
});

test('revocation on the final decision leaves complete bytes private pending review', async t => {
  const f = fixture(t);
  const cancel = new AbortController();
  let checks = 0;
  const a = f.open({ revoked: cancel.signal, authorize(g, scope, action) {
    if (action === 'finish' && ++checks === 2) cancel.abort();
    return f.authorize(g, scope, action);
  } });
  await assert.rejects(a.run(), /revoked/);
  assert.equal(fs.existsSync(f.done), false);
  assert.equal(fs.statSync(f.part).size, bytes.length);
  await f.open({ readRange() { throw Error('unexpected range'); } }).run();
  assert.deepEqual(fs.readFileSync(f.done), bytes);
});

test('revocation after private rename withholds success and cannot recall the file', async t => {
  const f = fixture(t);
  const a = f.open({ authorize: (g, scope, action) => action !== 'receipt' });
  await assert.rejects(a.run(), /revoked/);
  assert.equal(a.status().state, 'held');
  assert.equal(a.status().guestPublish, false);
  assert.deepEqual(fs.readFileSync(f.done), bytes);
});

for (const elapsed of [899999, 900000, 900001]) {
  test('synchronous source returns after ' + elapsed + ' ms of a longer grant', async t => {
    const f = fixture(t);
    let time = now;
    const a = f.open({ review: { ...f.inputs.review, expiresAt: now + 3600000 },
      clock: () => time, readRange(...args) {
        time = now + elapsed;
        return f.readRange(...args);
      } });
    if (elapsed < 900000) {
      assert.equal((await a.run()).state, 'verified-private');
    } else {
      await assert.rejects(a.run(), /expired/);
      assert.equal(fs.existsSync(f.done) || fs.existsSync(f.part), false);
      assert.deepEqual(f.ranges, [0]);
    }
  });
}

for (const boundary of ['opening', 'second-range', 'post-hash', 'receipt']) {
  test('attempt ceiling at ' + boundary + ' retains prior private bytes', async t => {
    const f = fixture(t);
    const old = Buffer.from('previous fictional archive');
    const prior = path.join(f.inputs.root, sha(old) + '.lrpack');
    fs.writeFileSync(prior, old);
    let time = now, checks = 0;
    const a = f.open({ review: { ...f.inputs.review, expiresAt: now + 3600000 },
      clock: () => time, readRange(...args) {
        if (boundary === 'second-range' && args[1] > 0) time += 900000;
        return f.readRange(...args);
      },
      authorize(grant, scope, action) {
        if ((boundary === 'opening' && action === 'open') ||
            (boundary === 'post-hash' && action === 'finish' && ++checks === 2) ||
            (boundary === 'receipt' && action === 'receipt')) time += 900000;
        return f.authorize(grant, scope, action);
      } });
    await assert.rejects(a.run(), /expired/);
    assert.equal(a.status().state, 'held');
    assert.equal(a.status().guestPublish, false);
    assert.deepEqual(fs.readFileSync(prior), old);
    assert.equal(fs.existsSync(f.done), boundary === 'receipt');
    if (boundary === 'opening') assert.deepEqual(f.ranges, []);
    if (boundary === 'second-range') assert.equal(fs.statSync(f.part).size, MAX_CHUNK);
    if (boundary === 'post-hash') assert.deepEqual(fs.readFileSync(f.part), bytes);
  });
}
