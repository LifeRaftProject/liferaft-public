'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

for (const language of ['en', 'es']) {
  test(language + ' / review installed reading collections privately before publishing', () => {
    const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/admin.' + language) };
    const packages = ['north', 'south'].map((id, i) => ({
      id, title: { en: 'Library', es: 'Biblioteca' }, version: '1.0.0', state: 'private',
      manifest_sha256: String(i).repeat(64), publisher: 'Fixture', signature: 'valid',
      created: '2025-01-01', files: 4, size_bytes: 3000000, checked_files: 4
    }));
    const storage = { state: 'ok', total_bytes: 8000000, free_bytes: 1500000 };
    const state = { content: { packages }, status: { storage }, device: { capabilities: { card: 'yes' } } };
    const ui = vm.createContext({ window: {}, document: {}, owner: { state }, PANELS: {},
      TEXT: { [language]: labels }, send: () => assert.fail('review must be local') });
    for (const name of ['base', 'admin-upload', 'admin-content']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', name + '.js'), 'utf8'), ui);
    }
    ui.language = language;
    ui.el = (tag, attrs, children) => ({ tag, ...attrs,
      get firstChild() { return this.children[0]; },
      getAttribute(key) { return this[key]; },
      focus() { ui.document.activeElement = this; },
      children: [].concat(children || []) });
    ui.add = (parent, children) => parent.children.push(...[].concat(children));
    const walk = n => n ? [n, ...n.children.flatMap(walk)] : [];
    const text = n => walk(n).map(part => part.text).filter(Boolean).join(' ');
    const file = (ext, size) => ({ path: 'internal-name.' + ext, size });
    const item = { kind: 'download', languages: ['en', 'es'], license: 'CC BY 4.0',
      title: { en: 'Juniper', es: 'Enebro' }, files: { en: file('epub', 123000), es: file('pdf', 456000) } };
    ui.packageLists[packages[0].manifest_sha256] = { items: [item, { ...item, kind: 'article', files: { any: file('html', 100) } }] };
    ui.packageLists[packages[1].manifest_sha256] = { items: [{ ...item, kind: 'document', title: { en: 'Aspen' }, files: { any: file('txt', 890) } }] };
    const review = row => walk(row).find(n => n.tag === 'details');
    const mixed = { ...item, files: { en: file('EPUB', 123), es: file('PdF', 456), any: file('TxT', 789) } };
    const preview = ui.readingReview(packages[0], [mixed]);
    assert.ok(preview);
    assert.match(text(preview), /EPUB, PDF, TXT/);
    assert.equal(mixed.files.es.path, 'internal-name.PdF');
    assert.equal(ui.readingReview(packages[0], [{ ...item, files: { any: file('PDF.zip', 123) } }]), null);
    const rows = ui.packageRows();
    for (const [i, row] of rows.entries()) {
      const detail = review(row);
      assert.ok(detail);
      assert.equal(detail.children[0].tag, 'summary');
      assert.ok(text(detail.children[0]).includes(packages[i].id));
      assert.ok(text(detail.children[0]).includes(ui.formatBytes(packages[i].size_bytes)));
      assert.ok(!text(detail).includes('CC BY'));
      detail.open = true;
      detail.on.toggle();
      const first = text(detail);
      detail.on.toggle();
      assert.equal(text(detail), first);
      assert.ok(first.includes(labels['content.free']) && first.includes(ui.formatBytes(storage.free_bytes)));
      assert.ok(first.includes('CC BY 4.0'));
      assert.doesNotMatch(first, /internal-name|HTML/);
      assert.ok(!walk(detail).some(n => n.href || n.tag === 'button'));
      assert.equal(packages[i].state, 'private');
      assert.equal(walk(row).filter(n => n['data-publish']).length, 1);
    }
    assert.ok(text(review(rows[0])).includes(item.title[language]));
    assert.match(text(review(rows[0])), /EPUB.*123 KB.*PDF.*456 KB/);
    assert.doesNotMatch(text(review(rows[0])), /Aspen/);
    assert.match(text(review(rows[1])), /Aspen.*TXT.*890 B/);
    // Run the verification poll redraw with the same package in a new state object.
    ui.document.addEventListener = () => {};
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/admin-main.js'), 'utf8'), ui);
    Object.assign(ui.owner, { state, tab: 'content' });
    const list = ui.el('div', {}, rows), title = ui.el('h1'), outside = ui.el('input');
    const nodes = { 'package-list': list, 'tab-title': title, 'storage-summary': ui.el('div') };
    ui.byId = id => nodes[id];
    ui.clear = node => { node.children = []; return node; };
    ui.storageSummary = () => [];
    list.querySelector = () => null;
    list.querySelectorAll = selector => {
      assert.equal(selector, '[data-review]');
      return walk(list).filter(n => n['data-review']);
    };
    const first = () => review(list.children[0]);
    const focus = node => { ui.document.activeElement = node; };
    const original = packages[0];
    const hash = 'b'.repeat(64);
    ui.packageLists[hash] = { items: [item] };
    focus(first().firstChild);
    state.content.packages = [{ ...original, state: 'checking' }, packages[1]];
    ui.refillQuietly();
    assert.equal(list.children[0]['data-state'], 'checking');
    assert.equal(first().open, true);
    assert.equal(ui.document.activeElement, first().firstChild);
    first().on.toggle();
    assert.ok(text(first()).includes('CC BY'));
    focus(outside);
    ui.refillQuietly();
    assert.equal(ui.document.activeElement, outside);
    assert.equal(first().open, true);
    for (const replacement of [{ ...original, manifest_sha256: hash }, { ...original, id: 'other' }, null]) {
      state.content.packages = packages;
      ui.refillQuietly();
      const delayed = first();
      delayed.open = true;
      focus(delayed.firstChild);
      state.content.packages = replacement ? [replacement] : [];
      delayed.on.toggle();
      assert.ok(!text(delayed).includes('CC BY'));
      ui.refillQuietly();
      assert.ok(!first()?.open);
      assert.equal(ui.document.activeElement, title);
    }
    state.content.packages = packages;
    const waiting = review(ui.packageRows()[0]);
    waiting.open = true;
    storage.state = 'error';
    waiting.on.toggle();
    assert.ok(!text(waiting).includes('CC BY'));
    storage.state = 'ok';
    storage.free_bytes = null;
    const unknown = review(ui.packageRows()[0]);
    unknown.open = true; unknown.on.toggle();
    assert.ok(!text(unknown).includes(labels['content.free']));
    storage.state = 'error';
    assert.ok(!review(ui.packageRows()[0]));
    storage.state = 'ok';
    ui.packageLists[packages[0].manifest_sha256] = { problem: true };
    assert.ok(!review(ui.packageRows()[0]));
    packages[1].state = 'damaged';
    assert.ok(!review(ui.packageRows()[1]));
  });
}

for (const order of ['index first', 'scan first']) {
  for (const outcome of ['offline', 'success', 'scan failed']) {
    test('manual card scan supersedes an older index read: ' + order + ', ' + outcome, async () => {
      const pack = { id: 'fixture', version: '1.0.0', state: 'private', manifest_sha256: 'a'.repeat(64) };
      const requests = [], nodes = { 'content-message': { id: 'content-message' }, scan: {} };
      const list = { querySelector: () => nodes.details };
      Object.assign(nodes, { 'package-list': list, details: {}, 'storage-summary': {} });
      const ui = vm.createContext({ window: {}, document: {} });
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/base.js'), 'utf8'), ui);
      Object.assign(ui, {
        PANELS: {}, owner: { tab: 'content', pauseGeneration: 0, state: {
          device: { capabilities: { card: 'yes' } }, content: { packages: [pack] }
        } },
        byId: id => nodes[id], formatDay: String, pick: title => title.en, explain: () => 'Offline',
        el: (tag, attrs) => ({ tag, ...attrs }), t: (key, args) => args?.list || key, say(node, text) { node.text = text; },
        clear(node) { node.children = []; return node; }, add(node, children) { node.children = children; },
        send(method, path) {
          return new Promise((resolve, reject) => requests.push({ method, path, resolve, reject }));
        }
      });
      for (const name of ['admin-upload', 'admin-content']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', name + '.js'), 'utf8'), ui);
      }
      ui.packageRows = ui.storageSummary = () => [];
      const flush = () => new Promise(resolve => setImmediate(resolve));
      const index = title => ({ package: pack.id, version: pack.version, items: [{ kind: 'map', languages: ['en'], title: { en: title }, license: 'Fixture' }] });
      ui.readLists();
      ui.scanContentCard();
      ui.readLists(); // Panel redraw while the scan is pending.
      const finishIndex = () => outcome === 'offline' ? requests[0].reject({ kind: 'offline' }) : requests[0].resolve(index('Earlier'));
      const finishScan = () => outcome === 'scan failed' ? requests[1].reject({ kind: 'offline' }) : requests[1].resolve();
      const [first, second] = order === 'index first' ? [finishIndex, finishScan] : [finishScan, finishIndex];
      first();
      await flush();
      assert.equal(requests.length, 2);
      assert.equal(ui.packageLists[pack.manifest_sha256], undefined);
      second();
      await flush();
      if (outcome === 'scan failed') {
        assert.equal(nodes['content-message'].text, 'Offline');
        assert.equal(ui.packageLists[pack.manifest_sha256], undefined);
        assert.equal(requests.length, 2);
        return;
      }
      assert.deepEqual(requests.map(r => [r.method, r.path]), [
        ['GET', 'package-index/fixture'], ['POST', 'packages/scan'], ['GET', 'package-index/fixture']
      ]);
      assert.equal(ui.packageLists[pack.manifest_sha256], undefined);
      requests[2].resolve(index('Current'));
      await flush();
      assert.ok(nodes.details.children.some(node => node.text === 'Current'));
      assert.equal(requests.length, 3);
      assert.equal(pack.state, 'private');
    });
  }
}
