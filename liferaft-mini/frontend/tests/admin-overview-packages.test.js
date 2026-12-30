'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

for (const language of ['en', 'es']) {
  const words = Object.assign({}, ...['common', 'owner', 'admin'].map(key => require('../src/locales/' + key + '.' + language)));
  function screen(storage, packages, support = 'yes', unreadable = 0) {
    const state = {
      board: {}, safety: {}, device: { capabilities: { card: support } }, hotspot: {}, power: {}, region: {}, announcements: [],
      status: { power: { battery_percent: {} }, storage: { state: storage }, time: { unix: null } },
      content: { packages, unreadable }, owner_network: { closes_in_seconds: 900 }
    };
    const nodes = {}, requests = [], timers = new Map();
    const ui = vm.createContext({
      window: {}, document: { addEventListener() {} }, CONFIG: { pages: { guest: 'index.html' } },
      TEXT: { en: words, [language]: words }, cardForGuests() {},
      setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); },
      async call(method, url) { requests.push([method, url]); return ui.reply(); }
    });
    for (const file of ['base', 'admin-views', 'admin-content', 'admin-main']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file + '.js'), 'utf8'), ui);
    }
    Object.assign(ui.owner, { state, token: 'fixture', tab: 'overview' });
    ui.language = language;
    ui.byId = id => nodes[id];
    ui.el = (tag, attrs, children) => {
      const node = { tag, ...attrs, textContent: attrs?.text, children: [].concat(children || []) };
      if (attrs?.id) nodes[attrs.id] = node;
      return node;
    };
    ui.add = (node, children) => node.children.push(...[].concat(children));
    const rows = ui.PANELS.overview().find(n => n?.children?.some(child => child?.tag === 'dl'))
      .children.find(child => child?.tag === 'dl').children;
    const value = key => rows[rows.findIndex(n => n.tag === 'dt' && n.text === words[key]) + 1];
    return { ui, state, timers, requests, nodes, count: value('fact.packages'), card: value('fact.card') };
  }

  test(language + ' / Overview distinguishes no slot, absent card, failed scan and empty library', () => {
    assert.equal(screen('none', [], 'no').count.textContent, words['content.builtin']);
    assert.equal(screen('none', []).count.textContent, words['content.unavailable']);
    assert.equal(screen('error', []).count.textContent, words['reason.unknown']);
    assert.equal(screen('ok', [], 'yes', 1).count.textContent, words['reason.unknown']);
    assert.equal(screen('ok', []).count.textContent, words['content.empty']);
    assert.equal(screen('none', [], 'unverified').count.textContent, words['content.unavailable']);
    const packages = [{ state: 'public', files: 30 }, { state: 'private', files: 12 }, { state: 'damaged', files: 1 }];
    assert.equal(screen('ok', packages).count.textContent, '1 / 3');
    assert.equal(screen('ok', packages, 'yes', 1).count.textContent, '1 / ' + words['reason.unknown']);
  });

  for (const result of ['public', 'card error', 'offline']) {
    test(language + ' / Overview follows a verification poll without replacing controls: ' + result, async () => {
      const { ui, state, timers, requests, nodes, card, count } = screen('ok', [{ state: 'checking' }, { state: 'private' }]);
      assert.equal(count.textContent, '0 / 2');
      const active = ui.document.activeElement = nodes['start-guests'];
      ui.reply = () => {
        if (result === 'offline') throw { kind: 'offline' };
        if (result === 'card error') return { ...state, status: { storage: { state: 'error' } }, content: { packages: [] } };
        return { ...state, content: { packages: [{ state: 'public' }, { state: 'private' }] } };
      };
      ui.watchChecks();
      const poll = [...timers.keys()].find(fn => timers.get(fn) === 1500);
      poll();
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(requests, [['GET', '/api/v1/admin/state']]);
      assert.equal(count.textContent, result === 'public' ? '1 / 2' : words['reason.unknown']);
      assert.equal(card.textContent, words[result === 'public' ? 'storage.ok' : result === 'offline' ? 'reason.unknown' : 'storage.error']);
      assert.equal(nodes['start-guests'], active);
      assert.equal(ui.document.activeElement, active);
    });
  }
}
