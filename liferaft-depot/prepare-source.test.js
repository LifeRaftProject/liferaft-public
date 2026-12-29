'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const rows = require('./fixtures/source-picker.input.json');

function run(input, ...args) {
  return spawnSync(process.execPath, [join(__dirname, 'preview-sources.js'), ...args],
    { input: JSON.stringify(input), encoding: 'utf8' });
}

test('filtered results keep input numbers and preparation isolates the selected edition', () => {
  const list = run(rows, 'reading');
  assert.match(list.stdout, /\[3\] Reading/);
  assert.match(list.stdout, /--prepare/);
  const result = run(rows, '--prepare', '2');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2025-02\.zim/);
  assert.doesNotMatch(result.stdout, /2025-01|Kolibri/);
  assert.ok(result.stdout.includes('b'.repeat(64)));
  for (const label of ['Nothing downloaded or shared', 'Rights review required', 'file unverified',
    '1572864 bytes', 'publisher', 'SHA-256', 'Stop', 'Your own files', 'Add it', 'What Guests See',
    'Save what guests see', 'offline']) assert.ok(result.stdout.includes(label), label);
});

test('room is a manual estimate and a shortfall stops before upload', () => {
  for (const room of [0, 1048575, 1048576]) {
    const result = run(rows, '--prepare', '1', '--room-bytes', String(room));
    assert.equal(result.status, 0, result.stderr);
    if (room < 1048576) {
      assert.ok(result.stdout.includes('short by ' + (1048576 - room) + ' bytes'));
      assert.doesNotMatch(result.stdout, /Add it|Save what guests see/);
    } else {
      assert.match(result.stdout, /estimate/);
      assert.match(result.stdout, /Add it/);
    }
  }
});

test('Kolibri gives a separate channel handoff without a Hub transfer', () => {
  const result = run(rows, '--prepare', '3');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Whole channel · 8388608 bytes/);
  assert.match(result.stdout, /No file digest/);
  assert.match(result.stdout, /Device → Channels/);
  assert.match(result.stdout, /offline/);
  assert.doesNotMatch(result.stdout, /Add it|SHA-256|\.zim|https:/);
});

test('bad selections, unsupported budgets and invalid hidden rows produce no instructions', () => {
  for (const args of [[], ['0'], ['4'], ['1.5'], ['1', '--room-bytes', '-1'],
    ['1', '--room-bytes', '9007199254740992'], ['3', '--room-bytes', '1'], ['2', 'extra']]) {
    const result = run(rows, '--prepare', ...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
  }
  const invalid = run([...rows, { ...rows[0], approvedIds: [] }], '--prepare', '2');
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /record 4/);
});

test('flag edition names that the owner upload would shorten', () => {
  for (const length of [100, 101]) {
    const name = 'a'.repeat(length - 8) + '_2025-01.zim';
    const row = structuredClone(rows[0]);
    row.links[0].href = 'https://lb.download.kiwix.org/zim/example/' + name;
    row.checksum = 'a'.repeat(64) + '  ' + name;
    const result = run([row], '--prepare', '1');
    assert.equal(result.status, 0, result.stderr);
    if (length === 100) assert.match(result.stdout, /Add it/);
    else {
      assert.match(result.stdout, /shorten/);
      assert.doesNotMatch(result.stdout, /Add it/);
    }
  }
});
