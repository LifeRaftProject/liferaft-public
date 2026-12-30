'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const town = require('../demo/fixtures').packages().find(one => one.manifest.id === 'example-town');

for (const delayed of [false, true]) {
  test('Maps reaches a later published index behind timeouts' + (delayed ? ' after its own outage' : ''), async () => {
    const packages = ['fir', 'elm', 'oak'].map(id => ({
      id, version: '1.0.0', index: 'index.json', title: { en: id }, signed: false
    }));
    const { id, version, title, index } = town.manifest;
    packages.push({ id, version, title, index, signed: false, manifest_sha256: town.sha256 });
    const catalog = { boot: 'fictional', content: { storage: 'ok' }, time: { unix: null }, packages };
    const timers = new Map();
    let now = 0, attempts = 0;
    const guest = vm.createContext({
      window: {}, document: { hidden: false }, language: 'en', media: () => ({}),
      keep: { set() {} },
      setTimeout(fn, ms) { timers.set(fn, now + ms); return fn; },
      clearTimeout(fn) { timers.delete(fn); },
      call(method, url, options) {
        if (url === '/api/v1/public/bootstrap') return Promise.resolve(catalog);
        if (url === 'content/' + id + '/' + index && (++attempts > 1 || !delayed)) {
          return Promise.resolve(JSON.parse(town.files[index].body));
        }
        return new Promise((resolve, reject) => guest.setTimeout(() => reject(new Error('timeout')), options.timeout));
      }
    });
    for (const file of ['guest-data.js', 'guest-views.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), guest);
    }
    // Run the real refresh schedule, flushing promise callbacks between timer events.
    await guest.refresh();
    for (;;) {
      await new Promise(resolve => setImmediate(resolve));
      const next = [...timers].sort((a, b) => a[1] - b[1])[0];
      if (!next || next[1] > 4 * guest.REFRESH_MS + 10000) break;
      now = next[1];
      timers.delete(next[0]);
      next[0]();
    }
    assert.equal(guest.mapsPresentation().items.length, 1);
    assert.equal(guest.mapsPresentation().items[0].item.id, 'town-map');
    assert.equal(guest.itemAvailability('example-town/town-map').state, 'ready');
    assert.equal(attempts, delayed ? 2 : 1, 'retain a successful index across refreshes');
  });
}

for (const abortable of [true, false]) {
  test('refresh during a package read ' + (abortable ? 'cancels the old fetch before resuming' : 'ignores a late result without AbortController'), async () => {
    const example = require('../../../liferaft-shared/fixtures/examples')['public-catalog.json'].good[0];
    const { id, version, title, index } = town.manifest;
    const catalog = { ...example, content: { ...example.content, storage: 'ok' },
      packages: [{ id, version, title, index, signed: false, manifest_sha256: town.sha256 }] };
    const pending = [], events = [];
    const reply = data => ({ status: 200, text: async () => JSON.stringify(data) });
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const guest = vm.createContext({
      window: abortable ? { AbortController } : {}, AbortController, document: {}, language: 'en', media: () => ({}),
      LRSchema: require('../../../liferaft-shared/js/schema'),
      SCHEMAS: require('../../../liferaft-shared/js/load-schemas').readAll(),
      keep: { set() {} }, setTimeout() {}, clearTimeout() {},
      fetch(url, options) {
        if (url === '/api/v1/public/bootstrap') return Promise.resolve(reply(catalog));
        events.push(url);
        return new Promise((resolve, reject) => {
          pending.push(resolve);
          options.signal?.addEventListener('abort', () => { events.push('abort'); reject(new Error('stopped')); });
        });
      }
    });
    for (const file of ['client.js', 'guest-data.js', 'guest-views.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), guest);
    }
    const url = 'content/' + id + '/' + index;
    await guest.refresh();
    await settle();
    assert.deepEqual(events, [url]);
    await guest.refresh();
    await settle();
    assert.deepEqual(events, abortable ? [url, 'abort', url] : [url, url]);
    assert.equal(guest.mapsPresentation().status, 'loading');
    pending[1](reply(JSON.parse(town.files[index].body)));
    await settle();
    assert.equal(guest.mapsPresentation().items.length, 1);
    pending[0](reply({}));
    await settle();
    assert.equal(guest.mapsPresentation().status, null);
    assert.equal(guest.itemAvailability('example-town/town-map').state, 'ready');
  });
}
