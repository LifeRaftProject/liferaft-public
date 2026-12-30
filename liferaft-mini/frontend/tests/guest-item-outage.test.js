'use strict';
/* Guest item routes with the public example package. No file is opened or saved. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const town = require('../demo/fixtures').packages().find(one => one.manifest.id === 'example-town');

function open(kind, locale) {
  const words = locale && require('../src/locales/guest.' + locale + '.json');
  const { id, version, title, index } = town.manifest;
  const entry = { id, version, title, index, signed: false, manifest_sha256: town.sha256 };
  const items = JSON.parse(town.files[index].body).items;
  const item = items.find(one => one.kind === (kind === 'map' ? 'map' : 'download'));
  item.kind = kind;
  const route = id + '/' + item.id;
  const document = { readyState: 'loading', addEventListener() {} };
  const walk = node => node && node.tag ? [node, ...node.children.flatMap(walk)] : [];
  const el = (tag, attrs, children = []) => ({
    tag, ...attrs, children: [].concat(children), style: {}, events: {},
    setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k]; },
    addEventListener(name, fn) { this.events[name] = fn; },
    insertBefore(child) { this.children.unshift(child); }, scrollIntoView() {},
    focus() { document.activeElement = this; }
  });
  const page = el('main', {});
  const find = fn => walk(page).find(fn);
  page.contains = node => walk(page).includes(node);
  page.querySelector = selector => find(n => n[selector.slice(1, -1)] != null);
  page.querySelectorAll = () => walk(page).filter(n => n.href || n['data-testid']);
  const ui = vm.createContext({
    document, window: { setTimeout() {}, clearTimeout() {} }, language: 'en', location: { hash: '#item=' + route },
    el, media: () => ({}), t: key => words?.[key] || key, pick: value => value.en, icon: () => null,
    formatDay: String, formatBytes: String,
    byId: key => key === 'page' ? page : find(n => n.id === key),
    clear(n) { n.children = []; return n; }, add(n, children) { n.children = children; }
  });
  for (const file of ['guest-data.js', 'guest-views.js', 'guest-main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  const catalog = { content: { storage: 'ok' }, packages: [entry], time: { unix: null } };
  ui.known.catalog = catalog;
  ui.known.state = 'live';
  ui.known.packages[ui.packageKey(entry)] = { items };
  ui.render = () => ui.renderPage(ui.readRoute());
  ui.render();
  return { ui, page, find, item, catalog, update: () => ui.updateItem(route) };
}

for (const kind of ['download', 'document', 'article']) {
  test(kind + ' link follows card loss, failed index and a recovered file path', () => {
    const { ui, page, find, item, catalog, update } = open(kind);
    const link = () => find(n => n.href?.startsWith('content/'));
    assert.ok(link());
    link().focus();
    ui.known.catalog = { ...catalog, content: { storage: 'none' }, packages: [] };
    update();
    assert.equal(link(), undefined);
    assert.equal(page['data-item-state'], 'unavailable');
    assert.equal(ui.document.activeElement.id, 'page-title');
    assert.equal(find(n => n['data-testid'] === 'item-retry').on.click, ui.refresh);
    ui.known.catalog = catalog;
    const key = ui.packageKey(catalog.packages[0]);
    ui.known.packages[key] = { problem: true, items: [] };
    update();
    assert.equal(link(), undefined);
    item.files.any.path = 'files/replacement.txt';
    ui.known.packages[key] = { items: [item] };
    update();
    assert.equal(link().href, 'content/example-town/files/replacement.txt');
    assert.equal(link().download, kind === 'download' ? 'replacement.txt' : null);
  });
}

test('a loaded map retains its zoom and marker until confirmed withdrawal', () => {
  const { ui, page, find, catalog, update } = open('map');
  const image = find(n => n.tag === 'img');
  image.events.load();
  find(n => n.text === 'map.in').on.click();
  find(n => n.tag === 'button' && n.class === 'link-card').on.click();
  ui.known.catalog = { ...catalog, content: { storage: 'error' }, packages: [] };
  update();
  assert.equal(find(n => n.tag === 'img'), image);
  assert.equal(find(n => n.class === 'map-sheet').style.width, '150%');
  assert.equal(find(n => n.class === 'map-marker').hidden, false);
  ui.known.catalog = { ...catalog, packages: [] };
  update();
  assert.equal(page['data-item-state'], 'missing');
  assert.equal(find(n => n.tag === 'img'), undefined);
});

for (const language of ['en', 'es']) {
  test('a failed map gives local recovery steps and leaves Print disabled in ' + language, () => {
    const { find } = open('map', language);
    find(n => n.tag === 'img').events.error();
    const message = find(n => n.role === 'alert').textContent;
    assert.match(message, /Wi-Fi/);
    assert.match(message, language === 'en' ? /owner.*map file/ : /propietario.*archivo del mapa/);
    assert.equal(find(n => n['data-testid'] === 'map-file-retry').hidden, false);
    assert.equal(find(n => n.text === require('../src/locales/guest.' + language + '.json')['guide.print']).disabled, true);
  });
}

for (const storage of ['none', 'error']) {
  test('selected download survives a saved listing but a late index cannot undo ' + storage + ' storage', async () => {
    const { ui, page, find, catalog, update } = open('download');
    const link = () => find(n => n['data-package-file']);
    const entry = catalog.packages[0];
    const index = JSON.parse(town.files[entry.index].body);
    let reply = catalog;
    const reads = [];
    Object.assign(ui, {
      keep: { set() {} }, setTimeout() {}, clearTimeout() {},
      async call(method, url) {
        assert.equal(method, 'GET');
        if (url === ui.CATALOG) {
          if (!reply) throw { kind: 'offline' };
          return reply;
        }
        assert.equal(url, ui.contentPath(entry.id, entry.index));
        return new Promise(resolve => reads.push(resolve));
      }
    });
    ui.changeListeners.push(update);
    await ui.refresh();
    const initial = link();
    assert.ok(initial);
    initial.focus();
    reply = null;
    await ui.refresh();
    assert.equal(ui.known.state, 'saved');
    assert.equal(link(), initial, 'a timeout alone does not withdraw a listing');
    assert.equal(reads.length, 0);

    const removed = { ...catalog, content: { storage }, packages: [] };
    reply = removed;
    await ui.refresh();
    assert.equal(link(), undefined);
    assert.equal(ui.document.activeElement.id, 'page-title');
    assert.equal(page['data-item-state'], 'unavailable');
    reply = catalog;
    await find(n => n['data-testid'] === 'item-retry').on.click();
    assert.equal(page['data-item-state'], 'loading');
    assert.equal(reads.length, 1);
    reply = removed;
    await ui.refresh();
    reads[0](index);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(page['data-item-state'], 'unavailable');
    assert.equal(link(), undefined);
    reply = null;
    await ui.refresh();
    assert.equal(ui.known.state, 'saved');
    assert.equal(link(), undefined, 'saved state uses the last card report');
    reply = catalog;
    await ui.refresh();
    assert.equal(reads.length, 2, 'read the index again after card recovery');
    assert.equal(link(), undefined);
    reads[1](index);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(link().href, initial.href);
  });
}

for (const kind of ['download', 'map']) {
  test(kind + ' bookmark with an extra segment never opens the matching prefix', () => {
    const { ui, page, find } = open(kind);
    const valid = ui.location.hash;
    for (const suffix of ['/old-copy', '%2Fold-copy']) {
      ui.location.hash = valid + suffix;
      ui.render();
      assert.equal(page['data-item-state'], 'missing');
      assert.ok(find(n => n.text === 'missing.text'));
      assert.equal(find(n => n['data-package-file'] || n.tag === 'img'), undefined);
      assert.equal(find(n => n['data-testid'] === 'item-retry'), undefined);
    }
    ui.location.hash = valid.replace('/', '%2F');
    ui.render();
    assert.equal(page['data-item-state'], 'ready');
    assert.ok(find(n => kind === 'map' ? n.tag === 'img' : n['data-package-file']));
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / valid bookmark distinguishes uncertain storage from confirmed withdrawal', () => {
    const { ui, page, find, catalog, update } = open('download', language);
    const labels = require('../src/locales/guest.' + language + '.json');
    const link = () => find(n => n['data-package-file']);
    link().focus();
    ui.known.catalog = { ...catalog, content: { storage: 'none' }, packages: [] };
    update();
    assert.equal(page['data-item-state'], 'unavailable');
    assert.ok(find(n => n.role === 'alert' && n.text === labels['item.unavailable.text']));
    assert.equal(link(), undefined);
    const retry = find(n => n['data-testid'] === 'item-retry');
    assert.equal(retry.on.click, ui.refresh);
    retry.focus();
    ui.known.catalog = { ...catalog, packages: [] };
    update();
    assert.equal(page['data-item-state'], 'missing');
    assert.ok(find(n => n.text === labels['item.absent.text']));
    assert.equal(link(), undefined);
    assert.equal(find(n => n['data-testid'] === 'item-retry'), undefined);
    assert.equal(ui.document.activeElement.id, 'page-title');
  });
}
