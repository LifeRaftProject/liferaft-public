'use strict';

// Offline examples only. Never request the fictional URLs or import the IDs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { create } = require('../liferaft-shared/js/schema');
const { readAll } = require('../liferaft-shared/js/load-schemas');
const { kiwixCandidate, kolibriCandidate } = require('./discovery');
const rows = require('./fixtures/source-picker.input.json');
const expected = require('./fixtures/source-picker.expected.json');

function preview(input, query) {
  return spawnSync(process.execPath, [join(__dirname, 'preview-sources.js'), query],
    { input: JSON.stringify(input), encoding: 'utf8' });
}

test('fictional normalized rows match the adapter and cannot stand in for a catalog', () => {
  const actual = rows.map(row => row.provider === 'kiwix'
    ? kiwixCandidate(row, row.checksum) : kolibriCandidate(row));
  assert.deepEqual(actual, expected);
  assert.ok(actual.every(item => item.rights === 'review-required'));
  const checker = create(readAll());
  const catalog = { schema: 'liferaft.depot-catalog/1', revision: 1, created: '2025-02-01', entries: [] };
  assert.equal(checker.isValid('depot-catalog.json', catalog), true);
  for (const item of actual) {
    assert.equal(checker.isValid('depot-catalog.json', { ...catalog, entries: [item] }), false);
  }
});

test('same title, separate editions with their own size and declared digest', () => {
  const run = preview(rows, 'math');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(rows[0].title, rows[1].title);
  assert.notEqual(expected[0].source, expected[1].source);
  for (const item of expected.slice(0, 2)) {
    assert.ok(run.stdout.includes([item.download_bytes + ' bytes', item.source,
      'Expected SHA-256 (file unverified) ' + item.media_hash].join('\n')));
  }
  assert.ok(!run.stdout.includes(expected[2].channel_id));
});

test('a public channel stays separate and an invalid hidden edition blocks all output', () => {
  const run = preview(rows, 'reading');
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.includes(expected[2].channel_id));
  assert.match(run.stdout, /Whole channel · 8388608 bytes/);
  assert.doesNotMatch(run.stdout, /SHA-256|https:/);
  const changed = structuredClone(rows);
  changed[1].checksum = changed[0].checksum;
  const invalid = preview(changed, 'reading');
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /Check record 2/);
});
