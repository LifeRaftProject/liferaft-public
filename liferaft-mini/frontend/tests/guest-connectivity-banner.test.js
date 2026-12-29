'use strict';
/* Run the guest catalog and guide paths with fictional responses and no network. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = ['guest-data', 'guest-views', 'guest-main'].map(name =>
  fs.readFileSync(path.join(__dirname, '../src/js', name + '.js'), 'utf8')).join('\n');

for (const language of ['en', 'es']) {
  const words = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
  for (const state of ['saved', 'none', 'invalid']) {
    test(language + ' ' + state + ': catalog banner leaves guide status to the shortcuts', async () => {
      let connected = false;
      const nodes = {}, catalog = { firmware: 'fixture', content: { storage: 'none' }, packages: [] };
      const guides = { guides: [{ id: 'example', shortcut: 'Example' }] };
      const page = vm.createContext({
        language, CONFIG: { version: 'fixture', guides: { [language]: 'fixture.json' } },
        window: {}, document: { readyState: 'loading', addEventListener() {} }, location: { hash: '' },
        media: () => ({}), icon: () => null, setTimeout() {}, clearTimeout() {},
        keep: { get() {}, set() {} }, formatTime: () => '12:34',
        t: (key, args) => words[key].replace('{time}', args?.time),
        byId: id => nodes[id] ||= { setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k]; } },
        el: (tag, attrs, children) => ({ tag, attrs, children }),
        clear(node) { node.children = []; }, add(node, children) { node.children = children; },
        async call(method, url) {
          if (!connected) throw { kind: state === 'invalid' && url === page.CATALOG ? 'invalid' : 'offline' };
          return url === page.CATALOG ? catalog : guides;
        }
      });
      vm.runInContext(source, page);
      page.changeListeners.push(page.renderState);
      if (state === 'saved') {
        page.known.catalog = catalog;
        page.known.receivedAt = Date.now();
      }
      await page.refresh();
      assert.equal(page.shortcuts()[0].attrs.role, 'status');
      await page.loadGuides(language);
      assert.equal(page.currentGuides(), null);
      const [message, retry] = nodes.state.children;
      assert.equal(message.attrs.text, words['state.' + state + '.text'].replace('{time}', '12:34'));
      assert.doesNotMatch(message.attrs.text, /guides|guías/i);
      if (state === 'saved') assert.match(message.attrs.text, /12:34/);
      const alert = page.shortcuts()[0];
      assert.equal(alert.attrs.role, 'alert');
      assert.equal(alert.children[0].attrs.text, words['guide.missing']);
      const [again, fallback] = alert.children[1].children;
      assert.equal(again.attrs.on.click, page.retryGuides);
      assert.equal(fallback.attrs.href, 'offline.html');

      connected = true;
      await retry.attrs.on.click();
      await page.guideRequests[language];
      assert.equal(nodes.state.hidden, true);
      assert.equal(page.shortcuts()[0].attrs.href, '#guide=example');
    });
  }
}
