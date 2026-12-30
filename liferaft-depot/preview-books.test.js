'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { searchBooks: find } = require('./book-catalog');
const searchBooks = (data, filters) => find(data, filters, 'gutendex');
const MAX_BYTES = 4 * 1024 * 1024;

function item(id, fields = {}) {
  return {
    id, title: 'The Practice Shelf', authors: [{ name: 'Example Press', birth_year: null, death_year: null }],
    languages: ['en'], subjects: [], bookshelves: [], translators: [], summaries: [],
    media_type: 'Text', copyright: false, formats: {}, download_count: 0, ...fields
  };
}

const page = (...results) => ({ count: results.length, previous: null, next: null, results });
const bytes = data => Buffer.from(JSON.stringify(data));
const catalog = page(
  item(7, { subjects: ['Juvenile fiction'], bookshelves: ['Adventure'], languages: ['es', 'en'],
    formats: { 'application/epub+zip': 'https://files.invalid/7', 'text/plain; charset=utf-8': 'https://files.invalid/7b' } }),
  item(3, { title: 'A Study of Belief', subjects: ['Religion -- History'], bookshelves: ['Education'],
    languages: ['es'], formats: { 'application/pdf': 'https://files.invalid/3' } }),
  item(9, { title: 'Fiction in a Title', bookshelves: ['Non-fiction'], subjects: ['Biology'] })
);
const search = f => searchBooks(bytes(catalog), f).books.map(b => b.id);
function run(input, ...args) {
  return spawnSync(process.execPath, [join(__dirname, 'preview-books.js'), '--gutendex', ...args], { input, encoding: 'utf8' });
}

test('topic filters use headings, including overlaps and free genre phrases', () => {
  assert.deepEqual(search({ topic: 'religion' }), [3]);
  assert.deepEqual(search({ topic: 'children' }), [7]);
  assert.deepEqual(search({ topic: 'education' }), [3]);
  assert.deepEqual(search({ topic: 'fiction' }), [7]);
  assert.deepEqual(search({ genre: 'adventure', language: 'ES', format: 'epub' }), [7]);
  assert.deepEqual(search({ search: 'press shelf', language: 'es', format: 'txt' }), [7]);
  assert.deepEqual(search({ topic: 'religion', language: 'en' }), []);
  assert.deepEqual(search({ format: 'PDF' }), [3]);
});

test('US declaration never implies permission, byte verification or a downloadable edition', () => {
  const supplied = page(item(1, { copyright: true }), item(2, { copyright: null }),
    item(3, { media_type: 'Sound' }), item(4, { rights_verified: true, drm_verified: true,
      download_bytes: 20, sha256: 'a'.repeat(64), summaries: ['omitted'], approved: true,
      formats: { 'text/html': 'https://files.invalid/ignored' } }));
  const { books, excluded } = searchBooks(bytes(supplied));
  assert.equal(excluded, 3);
  assert.equal(books.length, 1);
  const [b] = books;
  assert.equal(b.id, 4);
  assert.equal(b.declared_rights, 'public-domain-us');
  assert.equal(b.rights, 'review-required');
  assert.deepEqual([b.rights_verified, b.drm_verified, b.digest_verified], [false, false, false]);
  assert.deepEqual([b.download_bytes, b.sha256], [null, null]);
  assert.deepEqual(b.formats, []);
  assert.doesNotMatch(JSON.stringify(b), /approved|omitted|files\.invalid/);
});

test('multiple supplied pages give stable IDs, even for identical titles', () => {
  const a = page(item(77));
  const b = page(item(12));
  const forward = searchBooks(bytes([a, b]));
  assert.deepEqual(forward, searchBooks(bytes([b, a])));
  assert.deepEqual(forward.books.map(x => x.id), [12, 77]);
  assert.throws(() => searchBooks(bytes([a, page(item(77, { copyright: true }))])));
});

test('bad records and options fail closed', () => {
  for (const bad of [item(0), item(1.25), item(2, { title: 'hidden\u202e' }), item(3, { languages: [''] }),
    item(4, { copyright: 'false' }), item(5, { formats: null }), item(6, { bookshelves: 'Fiction' })]) {
    assert.throws(() => searchBooks(bytes(page(bad))));
  }
  for (const filters of [{ topic: 'other' }, { format: 'html' }, { language: 'English' }, { approve: true }]) {
    assert.throws(() => searchBooks(bytes(catalog), filters));
  }
});

test('bounded UTF-8 pages and record counts', () => {
  for (const invalid of [Buffer.from([255]), Buffer.alloc(MAX_BYTES + 1), bytes([]),
    bytes(Array(65).fill(page())), bytes(page(...Array.from({ length: 33 }, (_, i) => item(i + 1)))),
    bytes({ ...catalog, count: 1 })]) assert.throws(() => searchBooks(invalid));
  assert.deepEqual(searchBooks(bytes(page())), { scanned: 0, excluded: 0, invalid: 0, books: [] });
});

test('real CLI filters the supplied page without returning pagination or file links', () => {
  const data = bytes({ ...catalog, count: 80, next: 'https://next.invalid/page' });
  const r = run(data, '--topic', 'religion', '--language', 'es', '--format', 'pdf');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /#3 · A Study of Belief/);
  assert.match(r.stdout, /https:\/\/www.gutenberg.org\/ebooks\/3/);
  assert.match(r.stdout, /Nothing downloaded or shared/);
  assert.doesNotMatch(r.stdout, /\.invalid|#7|#9/);
});

test('CLI distinguishes no matches from invalid input and gives a next step', () => {
  const empty = run(bytes(catalog), '--language', 'fr');
  assert.equal(empty.status, 0);
  assert.match(empty.stdout, /Try fewer filters/);
  const bad = run(bytes(catalog), '--format', 'txt', '--format', 'pdf');
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '');
  assert.match(bad.stderr, /Check filters/);
  assert.match(run(bytes(catalog), '--search', 'biology').stdout, /No supported format listed/);
});

const { gzipSync } = require('node:zlib');
const header = 'Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves';
const lines = [
  '18,Text,2026-01-01,"An ""Example"",\r\nTest Translation","en, es","Example, Press",Buddhism; Education,BQ,Religion',
  '14,Text,2026-01-01,Another Test Translation,es,,Judaism,,Religion',
  '22,Text,,Practice Stories,en,,Adventure fiction,,Children’s Literature',
  '25,Sound,,Recording,en,,,,'
];
const csv = Buffer.from('\ufeff' + [header, ...lines].join('\r\n'));
const csvRun = (input, ...args) => spawnSync(process.execPath, [join(__dirname, 'preview-books.js'), ...args],
  { input, encoding: 'utf8' });

test('official CSV structure, gzip and quoted multiline fields with unknown rights', () => {
  const result = find(csv);
  assert.deepEqual(find(gzipSync(csv)), result);
  assert.equal(result.scanned, 4);
  assert.equal(result.excluded, 1);
  assert.equal(result.invalid, 0);
  const book = result.books[1];
  assert.equal(book.title, 'An "Example", Test Translation');
  assert.deepEqual(book.languages, ['en', 'es']);
  assert.deepEqual(book.authors, ['Example, Press']);
  assert.equal(book.formats, null);
  assert.equal(book.declared_rights, 'unknown');
  assert.equal(book.rights_verified, false);
  assert.equal(book.download_bytes, null);
  assert.equal(find(csv, { format: 'epub' }).books.length, 0);
});

test('explicit tradition terms are alternatives, other filters intersect, no search terms returned', () => {
  const result = find(csv, { topic: 'religion', tradition: ['Buddhism', 'Judaism', 'unmatched'],
    language: 'es', translation: 'test translation' });
  assert.deepEqual(result.books.map(b => b.id), [14, 18]);
  assert.doesNotMatch(JSON.stringify(result), /unmatched/);
  assert.deepEqual(find(csv, { topic: 'education', tradition: ['Judaism'] }).books, []);
  assert.equal(find(csv, { topic: 'children' }).books[0].id, 22);
  assert.throws(() => find(csv, { tradition: [] }));
});

test('malformed CSV, duplicate IDs and decompression errors cannot return partial results', () => {
  for (const input of ['other', header + '\n12,Text', header + '\n1,Text,,"broken',
    header + '\n' + lines[1] + '\n' + lines[1], header + '\n1,Text,,"bad"x,en,,,,']) {
    assert.throws(() => find(Buffer.from(input)));
  }
  assert.throws(() => find(gzipSync(csv).subarray(0, 15)));
  assert.equal(find(Buffer.from(header + '\n1,Text,,\u001bTest,en,,,,')).invalid, 1);
});

test('real CSV command supports local multi-selection, clear format limitation and empty results', () => {
  const r = csvRun(gzipSync(csv), '--tradition', 'Buddhism', '--tradition', 'Judaism', '--language', 'es');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 matches in 4/);
  assert.match(r.stdout, /Rights and formats unknown/);
  assert.match(r.stdout, /#14 .*#18 /s);
  assert.equal(csvRun(csv, '--format', 'epub').status, 1);
  assert.match(csvRun(csv, '--language', 'fr').stdout, /No matching books/);
});

test('CLI pages large catalogs by ID', () => {
  const input = Buffer.from([header, ...Array.from({ length: 26 }, (_, i) =>
    (26 - i) + ',Text,,Test,en,,,,')].join('\n'));
  const first = csvRun(input);
  assert.match(first.stdout, /Next results · use --page 2/);
  assert.doesNotMatch(first.stdout, /#26 ·/);
  const next = csvRun(input, '--page', '2');
  assert.match(next.stdout, /#26 ·/);
  assert.doesNotMatch(next.stdout, /#25 ·/);
});

test('CSV display adjustments preserve the ID and keep other unsafe labels closed', () => {
  const input = Buffer.from([header,
    '8,Text,,Ex\u00adample\u0097\u009c,en,Test\u200f Press\u200e,Ed\u200bucation,,',
    '9,Text,,Rejected\u202e,en,,,,',
    '10,Text,,Rejected\u001b,en,,,,'].join('\n'));
  const { books, invalid } = find(input);
  assert.equal(invalid, 2);
  assert.equal(books.length, 1);
  assert.equal(books[0].id, 8);
  assert.equal(books[0].display_adjusted, true);
  assert.deepEqual(books[0].topics, ['education']);
  assert.deepEqual(books[0].authors, ['Test Press']);
  assert.equal(books[0].title, 'Example\ufffd\ufffd');
  const shown = csvRun(input);
  assert.equal(shown.status, 0);
  assert.match(shown.stdout, /Display adjusted/);
  assert.doesNotMatch(shown.stdout, /[\u00ad\u200b\u200e\u200f\u0097\u009c\u001b\u202e]/);
});
