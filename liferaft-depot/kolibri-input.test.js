'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const source = 'https://studio.learningequality.org/api/public/v1/channels';
const example = { id: 'a'.repeat(32), name: 'Fictional story workshop', public: true,
  version: 3, published_size: 8388608 };
const encode = value => Buffer.from(JSON.stringify(value));
const read = (bytes, url = source) => require('./kolibri-input').kolibriPages(url, bytes);

test('project public fields only and hand off to the unchanged preview', () => {
  const pages = read(encode([{ ...example, icon_encoding: 'unused', matching_tokens: [],
    description: 'unused', language: 'eng', total_resource_count: 4 }]));
  assert.deepEqual(pages, [[{ provider: 'kolibri', subject: 'Kolibri', title: example.name,
    public: true, id: example.id, version: 3, published_size: 8388608 }]]);
  const run = spawnSync(process.execPath, [join(__dirname, 'preview-sources.js'), 'story'],
    { input: encode(pages[0]), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Rights review required/);
  assert.match(run.stdout, /No file digest/);
  assert.doesNotMatch(run.stdout, /unused/);
});

test('reject wrong provenance, malformed bytes and invalid top-level shape', () => {
  for (const url of [source + '?extra', source + '/', 'https://example.invalid/channels'])
    assert.throws(() => read(encode([]), url), /source/);
  for (const input of [null, '[]', Buffer.alloc(6 * 1024 * 1024 + 1), Buffer.from([255]),
    Buffer.from('['), encode({ results: [] }), encode(Array(257).fill(example))])
    assert.throws(() => read(input), /response/);
});

test('reject invalid or ambiguous records before returning any page', () => {
  for (const bad of [null, [], example, ...[{ public: false }, { name: ' ' }, { name: 'bad\nlabel' },
    { name: 'x'.repeat(121) }, { id: 'bad' }, { version: 0 }, { published_size: 1.5 },
    { approvedIds: [] }, { rights: 'redistributable' }, { source: 'unused' }
  ].map(fields => ({ ...example, id: 'b'.repeat(32), ...fields }))])
    assert.throws(() => read(encode([example, bad])), /channel 2$/);
});

test('preserve editions across bounded preview pages without truncation', () => {
  const rows = Array.from({ length: 256 }, (_, n) => ({ ...example,
    id: n.toString(16).padStart(32, '0'), name: 'Fictional ' + n }));
  const pages = read(encode(rows));
  assert.deepEqual(pages.map(page => page.length), [64, 64, 64, 64]);
  assert.ok(pages.every(page => encode(page).length <= 65536));
  assert.deepEqual(pages.flat().map(row => row.id), rows.map(row => row.id));
  assert.deepEqual(read(encode([])), []);
  rows[255].public = false;
  assert.throws(() => read(encode(rows)), /channel 256$/);
});

test('same titles keep distinct channel identities and require rights review across pages', () => {
  const { kolibriCandidate } = require('./discovery');
  const rows = Array.from({ length: 65 }, (_, i) =>
    ({ ...example, id: (i + 1).toString(16).padStart(32, '0') }));
  const pages = read(encode(rows));
  assert.deepEqual(pages.map(page => page.length), [64, 1]);
  const last = kolibriCandidate(pages[1][0]);
  assert.equal(last.channel_id, rows[64].id);
  assert.equal(last.rights, 'review-required');
  assert.equal(last.download_bytes, undefined);
  assert.equal(last.source, undefined);
  rows[64].id = rows[0].id;
  assert.throws(() => read(encode(rows)), /channel 65/);
});
