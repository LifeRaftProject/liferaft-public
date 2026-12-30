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

for (const language of ['en', 'es']) {
  test(language + ' / empty search can reach loaded guides without fetching the essentials file', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../src/pages/guest.html'), 'utf8');
    const footer = html.split('<footer')[1];
    const nav = footer.match(/<nav [^>]*data-i18n-label="guide.builtin"[^>]*>([\s\S]*?)<\/nav>/);
    assert.ok(nav, 'named guide navigation outside the replaceable page');
    assert.match(nav[1], /href="offline.html" data-i18n="offline.open"/);
    const link = nav[1].match(/<a id="foot-guides" href="([^"]+)" data-i18n="guide.builtin" hidden>/);
    assert.ok(link, 'no scripted route before a guide document is available');
    const labels = require('../src/locales/guest.' + language);
    assert.ok(labels['guide.builtin'] && labels['offline.open']);
    const nodes = {}, requests = [];
    const ui = vm.createContext({
      language, media: () => ({}), location: { hash: '' }, window: {}, document: { readyState: 'loading', addEventListener() {} },
      byId: id => nodes[id] ||= { addEventListener() {} },
      t: key => labels[key] || key, clear() {}, add() {},
      el: (tag, attrs, children) => ({ tag, ...attrs, children }),
      CONFIG: { guides: { [language]: 'fixture.json' } },
      async call(method, url) {
        requests.push([method, url]);
        if (requests.length === 1) throw { kind: 'offline' };
        return { guides: [{ id: 'fixture', section: 'guides', title: 'Juniper', blocks: [] }] };
      }
    });
    for (const name of ['guest-data', 'guest-views', 'guest-main']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', name + '.js'), 'utf8'), ui);
    }
    const noop = () => {};
    Object.assign(ui, { loadPreferences: noop, translatePage: noop, setUpDisplayControls: noop,
      languageListeners: [], renderEmergency: noop, renderState: noop, render: noop, refresh: noop,
      onChange: noop, LANGUAGES: [] });
    ui.window.addEventListener = noop;
    ui.start();
    ui.known.state = 'none';
    await ui.guideRequests[language];
    assert.equal(nodes['foot-guides'].hidden, true);
    const input = ui.document.activeElement = {};
    ui.retryGuides();
    await ui.guideRequests[language];
    assert.equal(ui.document.activeElement, input);
    assert.equal(nodes['foot-guides'].hidden, false);
    assert.equal(ui.searchPresentation('Unlisted').hits.length, 0);
    ui.location.hash = link[1];
    const route = ui.readRoute();
    assert.equal(route.name, 'view');
    const view = ui.topicView(route.value);
    assert.ok(view.parts.some(n => n.children?.some(child => child.href === '#guide=fixture')));
    assert.deepEqual(requests, [['GET', 'fixture.json'], ['GET', 'fixture.json']]);
  });
}
