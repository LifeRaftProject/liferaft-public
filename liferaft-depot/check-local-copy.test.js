'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

// Header-shaped fictional bytes only. These are not playable archives.
function book() {
  const data = Buffer.alloc(150000);
  data.write('ZIM\x04');
  data.writeBigUInt64LE(BigInt(data.length - 16), 72);
  return data;
}
function map() {
  const data = Buffer.alloc(256);
  data.write('PMTiles\x03');
  data.set([2, 2, 1, 4, 14], 97);
  return data;
}
const digest = data => createHash('sha256').update(data).digest('hex');
function run(kind, data, bytes = data.length, hash = digest(data), ...extra) {
  return spawnSync(process.execPath, [join(__dirname, 'check-local-copy.js'), kind, String(bytes), hash, ...extra],
    { input: data, encoding: 'utf8' });
}
function rejects(result, message) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, message);
}

test('multi-chunk book matches declared bytes, with a separate guest test', () => {
  const data = book();
  const result = run('zim', data, data.length, digest(data).toUpperCase());
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /150000 bytes.*SHA-256/);
  assert.match(result.stdout, /article/);
  assert.match(result.stdout, /permission/);
  assert.doesNotMatch(result.stdout, /library\/maps/);
});

test('regional copy needs its own digest, format and coverage checks', () => {
  const result = run('pmtiles', map());
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pmtiles verify/);
  assert.match(result.stdout, /coverage/);
  assert.match(result.stdout, /credits/);
  assert.doesNotMatch(result.stdout, /article/);
});

test('short, long and same-size changed copies stop before guidance', () => {
  const data = book();
  rejects(run('zim', data, data.length + 1), /short/);
  rejects(run('zim', data, data.length - 1), /long/);
  const changed = Buffer.from(data);
  changed[100000] = 1;
  rejects(run('zim', changed, data.length, digest(data)), /SHA-256/);
});

test('matching digest alone cannot qualify the wrong file or encoding', () => {
  rejects(run('zim', map()), /header/);
  rejects(run('pmtiles', book()), /header/);
  rejects(run('pmtiles', map().subarray(0, 126)), /header/);
  const changed = book();
  changed[72] ^= 1;
  rejects(run('zim', changed), /header/);
  for (const [offset, value] of [[7, 2], [97, 1], [98, 1], [99, 2], [100, 15], [101, 25]]) {
    const bad = map();
    bad[offset] = value;
    rejects(run('pmtiles', bad), /header/);
  }
});

test('invalid size, digest, format or extra arguments give usage only', () => {
  const data = map();
  for (const size of [0, -1, 1.5, '2e2', '9007199254740992']) rejects(run('pmtiles', data, size), /Usage/);
  for (const hash of ['', 'x'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
    rejects(run('pmtiles', data, data.length, hash), /Usage/);
  }
  rejects(run('kolibri', data), /Usage/);
  rejects(run('pmtiles', data, data.length, digest(data), '--share'), /Usage/);
});
