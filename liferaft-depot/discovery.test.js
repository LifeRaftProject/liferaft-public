'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { kiwixCandidate, kolibriCandidate } = require('./discovery');

const file = 'fictional_fractions_2025-02.zim';
const href = 'https://lb.download.kiwix.org/zim/example/' + file;
const link = { rel: 'http://opds-spec.org/acquisition/open-access',
  type: 'application/x-zim', href, length: '1234' };
const checksum = 'a'.repeat(64) + '  ' + file + '\n';
const channel = { public: true, id: 'b'.repeat(32), version: 2, published_size: 5678 };

test('one dated ZIM with a matching sidecar still requires rights review', () => {
  const result = kiwixCandidate({
    links: [{ type: 'text/html' }, link] }, checksum);
  assert.deepEqual(result, { reader: 'kiwix', rights: 'review-required',
    source: href, download_bytes: 1234, media_hash: 'a'.repeat(64), digest_verified: false });
});

test('ignore neither ambiguous acquisitions nor malformed size, URL or digest', () => {
  for (const links of [[], [link, link], [{ ...link, type: 'text/html' }]])
    assert.throws(() => kiwixCandidate({ links }, checksum), /acquisition-link/);
  for (const length of ['0', '1e3', '9007199254740992'])
    assert.throws(() => kiwixCandidate({ links: [{ ...link, length }] }, checksum), /length/);
  for (const url of [href + '?x', href.replace('2025-02', 'latest'), href.replace('kiwix.org', 'example.org')])
    assert.throws(() => kiwixCandidate({ links: [{ ...link, href: url }] }, checksum), /edition-url/);
  for (const text of [null, checksum + checksum, checksum.slice(1), checksum.replace('02.zim', '03.zim')])
    assert.throws(() => kiwixCandidate({ links: [link] }, text), /edition-checksum/);
});

test('public channel stays in Kolibri without a file URL or inferred permission', () => {
  assert.deepEqual(kolibriCandidate(channel),
    { reader: 'kolibri', rights: 'review-required', channel_id: channel.id,
      version: 2, published_size: 5678 });
  for (const change of [{ public: false }, { id: '' }, { published_size: -1 }, { version: null }])
    assert.throws(() => kolibriCandidate({ ...channel, ...change }), /public-channel/);
});

test('direct API rejects malformed containers with stable errors', () => {
  for (const input of [null, undefined, [], 'bad', 3, false]) {
    assert.throws(() => kiwixCandidate(input, checksum), { name: 'Error', message: 'entry' });
    assert.throws(() => kolibriCandidate(input), { name: 'Error', message: 'public-channel' });
  }
  for (const links of [null, {}, 'bad', [null], [[]], Array(2), [link, 1]])
    assert.throws(() => kiwixCandidate({ links }, checksum), { name: 'Error', message: 'acquisition-link' });
});

test('limit link count and metadata before matching', () => {
  const extra = { type: 'text/html' };
  const links = [...Array(15).fill(extra), link];
  assert.equal(kiwixCandidate({ links }, checksum).digest_verified, false);
  for (const bad of [[...links, extra], [link, { type: 'a'.repeat(121) }],
    [link, { rel: 'x'.repeat(121) }], [link, { href: 'x'.repeat(301) }]])
    assert.throws(() => kiwixCandidate({ links: bad }, checksum), /acquisition-link/);
  for (const key of ['title', 'subject']) {
    const field = { [key]: 'a'.repeat(121) };
    assert.throws(() => kiwixCandidate({ links: [link], ...field }, checksum), /entry/);
    assert.throws(() => kolibriCandidate({ ...channel, ...field }), /public-channel/);
  }
  assert.throws(() => kolibriCandidate({ ...channel, id: 'a'.repeat(4096) }), /public-channel/);
});

test('bound edition, URL, size and checksum independently', () => {
  const read = (url, size, hash) => kiwixCandidate({ links: [{ ...link, href: url, length: size }] }, hash);
  const filename = 'x'.repeat(200 - Buffer.byteLength(file)) + file;
  const url = href.replace(file, filename);
  const hash = checksum.replace(file, filename);
  assert.equal(read(url, '9007199254740991', hash).download_bytes, Number.MAX_SAFE_INTEGER);
  assert.throws(() => read(url.replace(filename, 'x' + filename), '1', hash.replace(filename, 'x' + filename)), /edition-url/);
  assert.throws(() => read(href.replace('example', 'x'.repeat(300)), '1', checksum), /edition-url/);
  assert.throws(() => read(href, '1'.repeat(4096), checksum), /length/);
  assert.throws(() => read(href, '1', 'a'.repeat(4096)), /edition-checksum/);
});

test('no injected approval, rights or verification flags', () => {
  for (const flag of [{ approvedIds: [] }, { rights: 'redistributable' }, { digest_verified: true }]) {
    assert.throws(() => kiwixCandidate({ links: [link], ...flag }, checksum), /entry/);
    assert.throws(() => kolibriCandidate({ ...channel, ...flag }), /public-channel/);
  }
});

test('normalized preview records must agree with their provider and checksum', () => {
  const row = { provider: 'kiwix', title: 'Fractions', subject: 'Math', links: [link], checksum };
  assert.equal(kiwixCandidate(row, checksum).rights, 'review-required');
  assert.throws(() => kiwixCandidate({ ...row, provider: 'kolibri' }, checksum), /entry/);
  assert.throws(() => kiwixCandidate({ ...row, checksum: 'a'.repeat(4096) }, checksum), /edition-checksum/);
  assert.throws(() => kolibriCandidate({ ...channel, provider: 'kiwix' }), /public-channel/);
});
