'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { bookStager } = require('./book-stage');
const { MAX_CHUNK } = require('./transfer');

const mirror = 'https://mirror.invalid/gutenberg/';
const source = mirror + 'cache/epub/987654321/pg987654321.txt';
const bytes = Buffer.from('*** START OF THE PROJECT GUTENBERG EBOOK 987654321 ***\n' +
  'Fictional fixture only.\n*** END OF THE PROJECT GUTENBERG EBOOK 987654321 ***\n');
const hash = data => createHash('sha256').update(data).digest('hex');
function review() {
  return { id: 987654321, provider: 'gutenberg', format: 'txt', version: 'fixture-1', source,
    bytes: bytes.length, sha256: hash(bytes), etag: '"fixture-1"', jurisdiction: 'US',
    expires: Date.now() + 60000, disposition: 'public-domain', access: 'unrestricted', drm: 'none',
    loan: false, privateCopy: true, machineAccess: true, reviewDigest: hash('fixture-review'),
    edition: hash('fixture-edition'), mirrorPolicy: hash('fixture-policy'), translation: hash('fixture-translation'),
    commentary: 'absent', illustrations: 'absent' };
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'book-stage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const state = { root, review: review(), calls: 0, approved: null, active: null };
  const headers = new Headers({ 'content-length': String(bytes.length), 'content-type': 'text/plain; charset=UTF-8',
    etag: state.review.etag });
  state.response = { status: 200, url: source, redirected: false, headers,
    body: [bytes.subarray(0, 7), bytes.subarray(7)] };
  const policy = { root, mirror, jurisdiction: 'US', reviewFor: () => state.review,
    consumeApproval: item => {
      if (state.approved !== item.binding) return false;
      state.approved = null;
      state.active = item.binding;
      return true;
    },
    stillAuthorized: binding => binding === state.active,
    transport: async (url, options) => {
      state.calls++;
      assert.equal(url, source);
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.headers['If-Match'], '"fixture-1"');
      state.signal = options.signal;
      return state.response;
    } };
  const client = bookStager(policy);
  state.propose = (budget = bytes.length) => client.propose(987654321, budget);
  state.approve = () => {
    const item = state.propose();
    state.approved = item.binding;
    return item;
  };
  state.stage = client.stage;
  state.empty = () => assert.deepEqual(fs.readdirSync(root), []);
  return state;
}

test('exact owner-approved bytes land only in a private non-executable stage', async t => {
  const f = fixture(t);
  const item = f.approve();
  assert.ok(Object.isFrozen(item));
  const staged = await f.stage(item);
  assert.equal(staged.binding, item.binding);
  assert.equal(staged.status, 'private-staged');
  assert.equal(staged.shareable, false);
  assert.equal(staged.digestMatched, true);
  assert.equal(staged.sha256, hash(bytes));
  assert.deepEqual(fs.readFileSync(staged.file), bytes);
  assert.equal(fs.statSync(staged.file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(staged.file)).mode & 0o777, 0o700);
  assert.equal(path.basename(staged.file), 'private.stage');
  await assert.rejects(f.stage(item), /proposal/);
  assert.equal(f.calls, 1);
});

test('absent expected digest is labeled local only, never independently matched', async t => {
  const f = fixture(t);
  f.review.sha256 = null;
  const staged = await f.stage(f.approve());
  assert.equal(staged.digestMatched, false);
  assert.equal(staged.sha256, hash(bytes));
  assert.equal(staged.shareable, false);
});

test('unsigned discovery claims cannot supply missing per-component evidence', t => {
  const f = fixture(t);
  for (const patch of [{ edition: null }, { translation: 'unknown' }, { commentary: 'restricted' },
    { illustrations: 'loan' }, { drm: 'unknown' }, { loan: true }, { privateCopy: false },
    { disposition: 'unknown' }, { access: 'restricted' }, { machineAccess: false }, { expires: 1 },
    { jurisdiction: 'ZZ' }, { mirrorPolicy: '' }, { reviewDigest: '' }, { sha256: 'invalid' },
    { id: 1 }, { version: '' }, { format: 'pdf' }, { etag: 'W/"weak"' }, { bytes: -1 }]) {
    f.review = { ...review(), rights_verified: true, ...patch };
    assert.throws(() => f.propose());
  }
  f.review = review();
  assert.throws(() => f.propose(bytes.length - 1));
  assert.throws(() => f.propose(9 * 1024 * 1024));
  assert.equal(f.calls, 0);
  f.empty();
});

test('strict mirror and exact identifier path, no site or arbitrary file URL', t => {
  for (const value of ['https://www.gutenberg.org/', 'https://gutenberg.org/', 'http://mirror.invalid/',
    'https://mirror.invalid:444/', 'https://mirror.invalid/../', 'https://127.0.0.1/']) {
    assert.throws(() => bookStager({ mirror: value }), /mirror/);
  }
  const f = fixture(t);
  for (const url of [source + '?query', source + '#ref', source.replace('pg987654321','pg1'),
    source.replace('mirror.invalid', 'other.invalid'), source.replace('/cache/', '/%63ache/')]) {
    f.review.source = url;
    assert.throws(() => f.propose(), /edition/);
  }
  assert.equal(f.calls, 0);
});

test('fresh review, exact approval and budget are required before transport', async t => {
  const f = fixture(t);
  await assert.rejects(f.stage(f.propose()), /approval/);
  const original = f.approve();
  await assert.rejects(f.stage({ ...original }), /proposal/);
  await assert.rejects(f.stage(f.propose(bytes.length + 1)), /approval/);
  for (const patch of [{ version: '2' }, { sha256: null }, { reviewDigest: hash('new') },
    { translation: 'absent' }, { bytes: bytes.length - 1 }, { etag: '"new"' }]) {
    f.review = review();
    const item = f.approve();
    Object.assign(f.review, patch);
    await assert.rejects(f.stage(item), /changed/);
  }
  assert.equal(f.calls, 0);
  f.empty();
});

test('redirects, size, media type, content encoding and version mismatches stop staging', async t => {
  const f = fixture(t);
  const response = f.response;
  for (const patch of [{ status: 302 }, { status: 206 }, { redirected: true }, { url: source + '/' }]) {
    f.response = { ...response, ...patch };
    await assert.rejects(f.stage(f.approve()), /source/);
    f.empty();
  }
  for (const [key, value] of Object.entries({ 'content-length': '2', etag: '"changed"',
    'content-encoding': 'gzip', 'content-type': 'text/html', 'content-range': 'bytes 1-2/2' })) {
    f.response = { ...response, headers: new Headers(response.headers) };
    f.response.headers.set(key, value);
    await assert.rejects(f.stage(f.approve()), /response/);
    f.empty();
  }
});

test('incomplete, oversized, corrupt and mislabeled data leave no payload', async t => {
  const f = fixture(t);
  for (const body of [[bytes.subarray(1)], [Buffer.alloc(MAX_CHUNK + 1)], [bytes, Buffer.from('!')],
    [Buffer.alloc(bytes.length)], [Buffer.alloc(0)]]) {
    f.response.body = body;
    await assert.rejects(f.stage(f.approve()));
    f.empty();
  }
  f.review.sha256 = null;
  f.response.body = [Buffer.alloc(bytes.length, 65)];
  await assert.rejects(f.stage(f.approve()), /text/);
  f.empty();
});

test('transport failure, revocation and cancellation stop and clean up', async t => {
  const f = fixture(t);
  for (const mode of ['abort', 'revoke', 'revision', 'interrupt']) {
    const controller = new AbortController();
    f.response.body = (async function* () {
      yield bytes;
      if (mode === 'abort') controller.abort();
      if (mode === 'revoke') f.active = null;
      if (mode === 'revision') f.review.version = 'changed';
      if (mode === 'interrupt') throw Error('fixture interruption');
    })();
    await assert.rejects(f.stage(f.approve(), controller.signal));
    assert.ok(f.signal.aborted);
    f.empty();
  }
});

test('private directory and actual space reserve required before transport', async t => {
  const f = fixture(t);
  fs.chmodSync(f.root, 0o755);
  await assert.rejects(f.stage(f.approve()), /directory/);
  fs.chmodSync(f.root, 0o700);
  t.mock.method(fs, 'statfsSync', () => ({ bavail: 1n, bsize: 4096n }));
  await assert.rejects(f.stage(f.approve()), /space/);
  f.empty();
  assert.equal(f.calls, 0);
});

test('a stalled iterator cannot hold the file open after cancellation', async t => {
  const f = fixture(t);
  const controller = new AbortController();
  f.response.body = (async function* () {
    yield bytes.subarray(0, 5);
    setImmediate(() => controller.abort());
    await new Promise(() => {});
  })();
  await assert.rejects(f.stage(f.approve(), controller.signal), /cancelled/);
  f.empty();
});

test('swapped temporary file is refused and an outside target remains untouched', async t => {
  const f = fixture(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-target-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const target = path.join(outside, 'fixture');
  fs.writeFileSync(target, 'unchanged');
  f.response.body = (async function* () {
    yield bytes;
    const temporary = path.join(f.root, fs.readdirSync(f.root)[0], 'input.part');
    fs.unlinkSync(temporary);
    fs.symlinkSync(target, temporary);
  })();
  await assert.rejects(f.stage(f.approve()), /file/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'unchanged');
  f.empty();
});

test('a stalled disk write does not leave a file', async t => {
  const f = fixture(t);
  t.mock.method(fs, 'writeSync', () => 0);
  await assert.rejects(f.stage(f.approve()), /write/);
  f.empty();
});
