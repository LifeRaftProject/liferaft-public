const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const web = join(__dirname, '../web');
const script = readFileSync(join(web, 'static/book-picker.js'), 'utf8');
const html = readFileSync(join(web, 'templates/owner/prepare.html'), 'utf8');
class Element {
  value = '';
  children = [];
  textContent = '';
  listeners = {};
  replaceChildren(...nodes) { this.children = nodes; }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  get text() { return [this.textContent, ...this.children.map(el => el.text)].join(' '); }
}
function setup() {
  const ids = new Map([...html.matchAll(/id="(book-[a-z]+)"/g)].map(m => [m[1], new Element()]));
  const field = name => ids.get('book-' + name);
  const window = new Element();
  const document = {
    getElementById(id) { return ids.get(id); },
    createElement(tag) {
      assert.ok(['details', 'summary', 'p'].includes(tag));
      return new Element();
    }
  };
  const Option = class extends Element {
    constructor(label, value) { super(); this.textContent = label; this.value = value; }
  };
  vm.runInNewContext(script, { document, window, Option, Blob, TextDecoder });
  const load = file => {
    field('file').files = [file];
    return field('file').listeners.change();
  };
  const filter = (name, value) => {
    field(name).value = value;
    field('filters').listeners.input();
  };
  return { window, field, load, filter, output: () => field('results').text };
}
const book = {
  id: 1, title: 'Counting <em>Shells</em>', subjects: ['Fractions'], bookshelves: ['Education'],
  authors: [{ name: 'Fictional writer' }], languages: ['en'], copyright: false, media_type: 'Text',
  formats: { 'application/pdf': 'https://example.invalid/file' }
};
const other = { ...book, id: 2, title: 'Shapes', languages: ['es'], subjects: ['Geometry'],
  formats: { 'application/epub+zip; charset=utf-8': 'untrusted' } };
function page(...results) {
  return new Blob([JSON.stringify({ count: 500, next: 'untrusted', previous: null, results })]);
}

test('local text metadata, literal labels and no link authority', async () => {
  const { load, field, output } = setup();
  await load(page(book, { ...book, id: 2, title: 'Restricted', copyright: true },
    { ...book, id: 3, title: 'Unknown', copyright: null }, { ...book, id: 4, media_type: 'Sound' }));
  assert.match(field('status').text, /1 of 1 texts.*3 excluded/);
  assert.match(output(), /Counting <em>Shells<\/em>/);
  assert.match(output(), /Local rights and file availability unknown/);
  assert.doesNotMatch(output(), /example.invalid|untrusted|Restricted|Unknown/);
  assert.doesNotMatch(script, /innerHTML|fetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage/);
});

test('title or author, shelf or subject, language and format all intersect', async () => {
  const { load, field, filter, output } = setup();
  await load(page(book, other));
  filter('title', 'writer');
  filter('subject', 'education');
  assert.match(field('status').text, /2 of 2/);
  filter('lang', 'es');
  assert.doesNotMatch(output(), /Counting/);
  filter('format', 'EPUB');
  assert.match(output(), /Shapes/);
  filter('subject', 'FRACtions');
  assert.match(field('status').text, /Reset filters/);
  field('reset').listeners.click();
  filter('format', 'PDF');
  assert.doesNotMatch(output(), /Shapes/);
  filter('title', 'shapes');
  assert.match(field('status').text, /No matches/);
  field('reset').listeners.click();
  assert.match(field('status').text, /2 of 2/);
});

test('bad snapshots clear old results, oversize is rejected before reading', async () => {
  const { load, field, output } = setup();
  for (const bad of [new Blob([Uint8Array.of(255)]), page(book, book), page({ ...book, title: 'bad\u202e' }),
    page(...Array.from({ length: 33 }, (_, n) => ({ ...book, id: n + 1 }))), page({ ...book, languages: ['en1'] })]) {
    await load(page(book));
    await load(bad);
    assert.match(field('status').text, /Cannot read/);
    assert.equal(output().trim(), '');
  }
  let read = false;
  await load({ size: 4194305, arrayBuffer() { read = true; } });
  assert.equal(read, false);
  await load(page({ ...book, copyright: null }));
  assert.match(field('status').text, /No qualifying texts/);
});

test('late page cannot replace another page or undo clear or pagehide', async () => {
  const { load, output, field, window } = setup();
  const data = page(book);
  for (const step of ['replace', 'clear', 'leave']) {
    const { promise, resolve } = Promise.withResolvers();
    const pending = load({ size: data.size, arrayBuffer: () => promise });
    if (step === 'replace') await load(page(other));
    if (step === 'clear') field('clear').listeners.click();
    if (step === 'leave') window.listeners.pagehide();
    resolve(await data.arrayBuffer());
    await pending;
    assert.doesNotMatch(output(), /Counting/);
    if (step === 'replace') assert.match(output(), /Shapes/);
    else assert.equal(output().trim(), '');
  }
});

test('words intersect within each field across titles, authors, subjects and shelves', async () => {
  const { load, field, filter, output } = setup();
  await load(page(book, other));
  filter('title', ' WRITER   shells ');
  filter('subject', 'education fractions');
  filter('lang', 'en');
  filter('format', 'PDF');
  assert.match(output(), /Counting/);
  assert.doesNotMatch(output(), /Shapes/);
  filter('title', 'writer fractions');
  assert.match(field('status').text, /No matches/);
  field('reset').listeners.click();
  filter('lang', 'es');
  filter('subject', 'geometry education');
  assert.match(output(), /Shapes/);
  assert.doesNotMatch(output(), /Counting/);
});

test('CSV handoff clears old matches and invalidates a late JSON page without reading CSV', async () => {
  const { load, field, output } = setup();
  const data = page(book);
  await load(data);
  assert.match(output(), /Counting/);
  let reads = 0;
  const csv = name => ({ name, size: 100, arrayBuffer() { reads++; } });
  await load(csv('pg_catalog.csv'));
  assert.equal(output().trim(), '');
  assert.equal(field('csv').open, true);
  const { promise, resolve } = Promise.withResolvers();
  const pending = load({ size: data.size, arrayBuffer: () => promise });
  await load(csv('pg_catalog.CSV.GZ'));
  resolve(await data.arrayBuffer());
  await pending;
  assert.equal(reads, 0);
  assert.equal(output().trim(), '');
  assert.equal(field('filters').hidden, true);
  assert.match(field('status').text, /computer instructions/);
  await load(data);
  assert.match(output(), /Counting/);
});
