'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const town = require('../demo/fixtures').packages().find(one => one.manifest.id === 'example-town');

async function run(hash, failed = false) {
  const { id, version, title, index } = town.manifest;
  const packages = [{ id: 'slow', version, title: { en: 'Fixture' }, index, signed: false },
    { id, version, title, index, signed: false }];
  const catalog = { packages, content: { storage: 'ok' }, time: { unix: null } };
  const reads = [];
  let clock = 0, busy = 0, peak = 0;
  const ui = vm.createContext({
    location: { hash }, window: {}, document: { readyState: 'loading', addEventListener() {} },
    media: () => ({}), language: 'en', keep: { set() {} }, setTimeout() {}, clearTimeout() {},
    async call(method, url, options) {
      if (url === '/api/v1/public/bootstrap') return catalog;
      reads.push({ url, at: clock });
      peak = Math.max(peak, ++busy);
      await Promise.resolve();
      busy--;
      if (url === 'content/slow/' + index) { clock += options.timeout; throw new Error('timeout'); }
      return JSON.parse(town.files[index].body);
    }
  });
  for (const file of ['guest-data.js', 'guest-views.js', 'guest-main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  if (failed) ui.known.packages[ui.packageKey(packages[1])] = { items: [], problem: true, failedGeneration: 1 };
  if (failed) ui.known.catalog = catalog;
  await ui.refresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(peak, 1);
  assert.equal(reads.length, 2);
  assert.equal(ui.known.catalog.packages[0].id, 'slow');
  assert.equal(ui.itemAvailability('example-town/town-map').state, 'ready');
  return reads.find(read => read.url === 'content/' + id + '/' + index).at;
}

test('a bookmarked map need not wait for an unrelated index timeout', async () => {
  assert.equal(await run('#item=example-town%2Ftown-map'), 0);
});

test('normal browsing and unknown bookmarks keep catalog order', async () => {
  for (const hash of ['', '#view=maps', '#item=absent/test']) assert.equal(await run(hash), 20000);
});

test('an already failed bookmark still gives unread indexes a turn', async () => {
  assert.equal(await run('#item=example-town/town-map', true), 20000);
});

for (const value of ['example-town', 'example-town/', 'example-town//town-map',
  'example-town/town-map/old', 'example-town%2Ftown-map%2Fold']) {
  test('an invalid item path does not promote a package: ' + value, async () => {
    assert.equal(await run('#item=' + value), 20000);
  });
}

test('an exact item path keeps priority with a literal separator', async () => {
  assert.equal(await run('#item=example-town/town-map'), 0);
});

for (const kind of ['document', 'download']) {
  test(kind + ' / Featured keeps focus by bookmark, never by matching title', () => {
    const nodes = {}, document = { readyState: 'loading', addEventListener() {} };
    function el(tag, attrs = {}, children = []) {
      return { tag, ...attrs, children, getAttribute(key) { return this[key]; },
        focus() { document.activeElement = this; } };
    }
    const byId = id => nodes[id] ||= el('div', { id });
    const ui = vm.createContext({
      document, window: {}, location: { hash: '' }, language: 'en', byId, el,
      media: () => ({}), t: key => key, pick: v => v?.en, pickLanguage: () => 'en',
      formatBytes: String, icon() {}, orderNotices: list => list, safetyOn() {}, boardMode() {},
      clear(node) {
        if (document.activeElement?.parentNode === node) document.activeElement = null;
        node.children = [];
        return node;
      },
      add(node, children) {
        node.children = children;
        for (const child of children) if (child) child.parentNode = node;
      }
    });
    for (const file of ['guest-data.js', 'guest-views.js', 'guest-main.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
    }
    const entry = { id: 'shelf', version: '1.0.0' };
    const other = { ...entry, id: 'other' };
    const item = { kind, id: 'book', title: { en: 'River' }, files: { any: { path: 'river.pdf', size: 10 } } };
    ui.known.state = 'live';
    ui.known.catalog = { home: { featured: ['package:shelf', 'package:other'] }, packages: [entry, other],
      content: { storage: 'ok' }, announcements: [], time: { unix: null }, hotspot: { password_required: true } };
    const shelf = ui.known.packages[ui.packageKey(entry)] = { items: [item] };
    ui.known.packages[ui.packageKey(other)] = { items: [item] };
    ui.renderHome('catalog');
    const links = () => nodes['featured-list'].children;
    links()[0].focus();
    shelf.items.unshift({ ...item, id: 'new' });
    ui.renderHome('packages');
    assert.equal(document.activeElement, links()[1]);
    assert.equal(document.activeElement.href, '#item=shelf/book');
    shelf.items.pop();
    ui.renderHome('catalog');
    assert.equal(ui.itemAvailability('shelf/book').state, 'missing');
    assert.equal(document.activeElement, byId('main'));
    assert.deepEqual(Array.from(links(), n => n.href), ['#item=shelf/new', '#item=other/book']);
    const outside = byId('search-input');
    outside.focus();
    ui.renderHome('packages');
    assert.equal(document.activeElement, outside);
  });
}
