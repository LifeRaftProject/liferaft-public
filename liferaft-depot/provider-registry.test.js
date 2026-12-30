'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { providers, normalize, browse } = require('./provider-registry');

const labels = { title: 'Example atlas', subject: 'Geography', languages: ['eng', 'es'], region: 'Example' };
const filename = 'example_all_2026-05b.zim';
const link = { type: 'application/x-zim', rel: 'http://opds-spec.org/acquisition/open-access',
  href: 'https://lb.download.kiwix.org/zim/example/' + filename, length: '12000' };
const sha256 = 'a'.repeat(64);
const zim = { ...labels, provider: 'kiwix', links: [link], checksum: sha256 + '  ' + filename };
const channel = { ...labels, provider: 'kolibri', public: true, id: 'a'.repeat(32),
  version: 3, published_size: 12000 };
const map = { ...labels, provider: 'protomaps', edition: 'example', version: '2026-04', bytes: 6500 };

test('dated Kiwix variant preserves exact edition and declared checksum without verification', () => {
  const c = normalize(zim);
  assert.equal(c.schema, 'liferaft.provider-card/1');
  assert.equal(c.edition, 'example/example_all');
  assert.equal(c.version, '2026-05b');
  assert.equal(c.date, '2026-05');
  assert.equal(c.bytes, 12000);
  assert.equal(c.sha256, sha256);
  assert.equal(c.trust, 'declared-digest');
  assert.equal(c.digestVerified, false);
  assert.equal(c.format, 'zim');
  assert.equal(JSON.stringify(c).includes(link.href), false);
  assert.throws(() => normalize({ ...zim, checksum: sha256 + '  other.zim' }), /checksum/);
});

test('incomplete listing retains unknowns, invalid supplied metadata fails closed', () => {
  const row = { ...zim, checksum: null, links: [{ ...link, length: null }] };
  const c = normalize(row);
  assert.equal(c.trust, 'metadata-only');
  assert.equal(c.bytes, null);
  assert.equal(c.sha256, null);
  for (const change of [{ length: '0' }, { length: '9007199254740992' }, { type: 'text/html' },
    { href: link.href + '?q=1' }, { href: link.href.replace('05b', '13') }, { href: 'https://example.invalid/' }])
    assert.throws(() => normalize({ ...row, links: [{ ...link, ...change }] }));
  assert.throws(() => normalize({ ...row, links: [link, link] }));
});

test('channel totals and version cannot become a downloadable package', () => {
  const c = normalize(channel);
  assert.equal(c.requirement, 'separate-kolibri');
  assert.equal(c.channelBytes, 12000);
  assert.equal(c.version, '3');
  assert.equal(c.bytes, null);
  assert.equal(c.sha256, null);
  assert.equal(c.canUpdate, false);
  for (const change of [{ public: false }, { version: 0 }, { sha256 }, { bytes: 1 }])
    assert.throws(() => normalize({ ...channel, ...change }));
});

test('PMTiles requires viewer checks and raw PBF requires conversion', () => {
  const pbf = { ...map, provider: 'geofabrik' };
  assert.equal(normalize(map).format, 'pmtiles');
  assert.equal(normalize(map).requirement, 'check-tile-type-and-style');
  assert.equal(normalize(pbf).requirement, 'convert-before-viewing');
  assert.throws(() => normalize({ ...pbf, format: 'pmtiles' }));
  assert.throws(() => normalize({ ...map, format: 'osm.pbf' }));
});

test('declared rights and digests never grant authorization for any format', () => {
  for (const [provider, capability] of Object.entries(providers)) {
    for (const format of capability.formats) {
      const row = provider === 'kiwix' ? zim : provider === 'kolibri' ? channel : { ...map, provider, sha256 };
      const c = normalize({ ...row, format, license: 'CC0-1.0' });
      assert.equal(c.declaredLicense, 'CC0-1.0');
      assert.equal(c.rights, 'review-required');
      assert.equal(c.digestVerified || c.canUpdate || c.canPublish, false);
      assert.ok(Object.isFrozen(c) && Object.isFrozen(c.languages));
    }
  }
  assert.throws(() => normalize({ ...map, provider: 'gutenberg' }));
  assert.throws(() => normalize({ ...map, provider: 'phet', format: 'exe' }));
});

test('local selection is explicit, exact and stable across identical labels', () => {
  const rows = [channel, zim, { ...map, languages: null }];
  assert.deepEqual(browse(rows, { providers: [] }), []);
  const q = { providers: ['kiwix', 'kolibri', 'protomaps'], language: 'ES',
    region: 'Example', subject: 'Geography' };
  assert.deepEqual(browse(rows, q).map(c => c.provider), ['kolibri', 'kiwix']);
  for (const change of [{ language: 'en' }, { region: 'Elsewhere' }, { subject: 'Other' }])
    assert.deepEqual(browse(rows, { ...q, ...change }), []);
  assert.throws(() => browse(rows, { providers: ['flatnotes'] }));
  assert.throws(() => browse(Array(1001).fill(map), q));
});

test('reject policy injection, unrecognized providers and malformed fields', () => {
  for (const change of [{ canPublish: true }, { rights: 'approved' }, { url: 'https://example.invalid' },
    { provider: 'notes' }, { provider: 'constructor' }, { languages: ['English'] }, { sha256: 'invalid' },
    { title: 'a\u202eb' }, { subject: ' ' }, { bytes: -1 }, { bytes: 2 ** 53 }])
    assert.throws(() => normalize({ ...map, ...change }));
});
