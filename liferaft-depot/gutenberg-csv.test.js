'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { catalogRows } = require('./gutenberg-csv');

const header = 'Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves\r\n';
const row = '1,Text,2020-01-01,Example,en,,,,';
const parse = body => Array.from(catalogRows(Buffer.from(header + body)));

test('rejects a single quoted empty field at EOF', () => {
  assert.throws(() => parse(row + '\r\n""'), /catalog/);
});

test('rejects a single quoted empty field before CRLF', () => {
  assert.throws(() => parse('""\r\n' + row), /catalog/);
});

test('ignores a blank line and preserves a quoted empty title in a nine-field row', () => {
  const rows = parse(row + '\r\n\r\n2,Text,2020-01-02,"",en,,,,');
  assert.deepEqual(rows.map(r => [r.id, r.title]), [[1, 'Example'], [2, '']]);
});
