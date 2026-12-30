'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const language of ['en', 'es']) {
  test(language + ' / live Mini with no card searches built-in guides without a permanent retry', async () => {
    const labels = require('../src/locales/guest.' + language);
    const catalog = { content: { storage: 'none' }, packages: [], announcements: [], time: { unix: null } };
    const guide = { id: 'fixture', title: 'Juniper', section: 'guides', blocks: [{ text: 'Tamarack' }] };
    let offline = false;
    const ui = vm.createContext({
      language, CONFIG: { guides: { [language]: 'fixture.json' } },
      document: {}, window: {}, media: () => ({}), keep: { set() {} }, setTimeout() {}, clearTimeout() {},
      el: (tag, attrs, children) => ({ tag, ...attrs, children }),
      t: (key, args) => (labels[key] || key).replace('{query}', args?.query),
      t2: key => labels[key + '.one'],
      async call(method, url) {
        assert.equal(method, 'GET');
        if (offline) throw { kind: 'offline' };
        if (url === '/api/v1/public/bootstrap') return catalog;
        assert.equal(url, 'fixture.json');
        return { guides: [guide] };
      }
    });
    for (const name of ['guest-data.js', 'guest-views.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', name), 'utf8'), ui);
    }
    const results = () => ui.searchPresentation('Tamarack');
    await ui.refresh();
    assert.equal(results().status, 'loading');
    await ui.loadGuides(language);
    for (const disconnected of [false, true, false]) {
      offline = disconnected;
      await ui.refresh();
      const view = results();
      assert.equal(view.hits[0].href, '#guide=fixture');
      assert.equal(view.status, offline ? 'incomplete' : null);
      assert.equal(view.retry, offline);
      assert.equal(ui.searchParts('Tamarack', view).some(part => part['data-testid'] === 'search-status'), offline);
    }
    const empty = ui.searchParts('Unlisted', ui.searchPresentation('Unlisted'));
    assert.equal(empty[0].text, labels['search.nothing'].replace('{query}', 'Unlisted'));
    assert.equal(ui.itemAvailability('unlisted/file').state, 'unavailable');
    catalog.content.storage = 'error';
    assert.equal(results().retry, true);
    catalog.content.storage = 'none';
    catalog.packages = [{ id: 'pending', version: '1.0.0' }];
    assert.equal(results().status, 'incomplete');
    catalog.packages = [];
    ui.known.guides = {};
    ui.known.guidesProblem = { kind: 'offline' };
    assert.equal(results().status, 'incomplete');
    assert.equal(ui.searchParts('Tamarack', results()).at(-1).role, 'alert');
  });
}
