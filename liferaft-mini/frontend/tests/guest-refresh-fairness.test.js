'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const example = require('../../../liferaft-shared/fixtures/examples')['public-catalog.json'].good[0];
const town = require('../demo/fixtures').packages().find(one => one.manifest.id === 'example-town');
const settle = () => new Promise(resolve => setImmediate(resolve));
const reply = data => ({ status: 200, text: async () => JSON.stringify(data) });

function fixture(abortable, hash) {
  const { id, version, title, index } = town.manifest;
  const packages = ['fir', 'elm', id].map(key => ({ id: key, version, title, index, signed: false }));
  const catalog = { ...example, content: { ...example.content, storage: 'ok' }, packages };
  const reads = [];
  const ui = vm.createContext({
    location: { hash }, window: abortable ? { AbortController } : {}, AbortController,
    document: { readyState: 'loading', addEventListener() {} }, language: 'en', media: () => ({}),
    LRSchema: require('../../../liferaft-shared/js/schema'),
    SCHEMAS: require('../../../liferaft-shared/js/load-schemas').readAll(),
    keep: { set() {} }, setTimeout() {}, clearTimeout() {},
    fetch(url, options) {
      if (url === '/api/v1/public/bootstrap') return Promise.resolve(reply(catalog));
      return new Promise((resolve, reject) => {
        reads.push({ id: url.split('/')[1], signal: options.signal, resolve });
        options.signal?.addEventListener('abort', () => reject(new Error('stopped')));
      });
    }
  });
  for (const file of ['client.js', 'guest-data.js', 'guest-views.js', 'guest-main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  return { ui, reads, catalog, async refresh() { await ui.refresh(); await settle(); } };
}

for (const abortable of [true, false]) {
  for (const bookmark of [false, true]) {
    test('interrupted queues rotate, abort=' + abortable + ', bookmark=' + bookmark, async () => {
      const { ui, reads, refresh } = fixture(abortable, bookmark ? '#item=elm%2Ffixture' : '#view=maps');
      const order = bookmark ? ['elm', 'fir', 'example-town'] : ['fir', 'elm', 'example-town'];
      for (let i = 0; i < 6; i++) {
        await refresh();
        assert.equal(reads.length, i + 1);
        if (abortable) assert.equal(reads.filter(read => !read.signal.aborted).length, 1);
      }
      assert.deepEqual(reads.map(r => r.id), order.concat(order));
      assert.equal(ui.mapsPresentation().status, 'loading');
      reads[5].resolve(reply(JSON.parse(town.files[town.manifest.index].body)));
      await settle();
      assert.equal(ui.itemAvailability('example-town/town-map').state, 'ready');
      assert.equal(reads.length, 7, 'only one next read after the current result');
      for (const old of reads.slice(0, 5)) old.resolve(reply({}));
      await settle();
      assert.equal(reads.length, 7, 'old queues do not resume');
      await refresh();
      assert.equal(ui.itemAvailability('example-town/town-map').state, 'ready');
      assert.equal(reads.filter(r => r.id === 'example-town').length, 2);
    });
  }
}

test('a replacement publication gets its own first bookmark read', async () => {
  const { reads, refresh, catalog } = fixture(true, '#item=elm/fixture');
  await refresh();
  catalog.packages[1].manifest_sha256 = 'a'.repeat(64);
  await refresh();
  assert.deepEqual(reads.map(r => r.id), ['elm', 'elm']);
});

test('a full catalog shares first reads and drops withdrawn attempt history', async () => {
  const { ui, reads, refresh, catalog } = fixture(true, '#view=maps');
  const entry = catalog.packages[0];
  catalog.packages = Array.from({ length: 32 }, (_, i) => ({ ...entry, id: 'sample-' + i }));
  for (let i = 0; i < catalog.packages.length; i++) await refresh();
  assert.deepEqual(reads.map(r => r.id), catalog.packages.map(p => p.id));
  catalog.packages = [];
  await refresh();
  assert.equal(Object.keys(ui.pendingAttempts).length, 0);
  assert.equal(reads.length, 32);
  assert.equal(ui.mapsPresentation().status, 'none');
});
