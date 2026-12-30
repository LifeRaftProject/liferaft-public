'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function content(language, card, state, packages = []) {
  const labels = { ...require('../src/locales/common.' + language + '.json'), ...require('../src/locales/admin.' + language + '.json') };
  const timers = [];
  const ui = vm.createContext({
    CONFIG: { pages: { guest: 'index.html' } }, PANELS: {}, checkProblem: null, checkBusy: false, say() {},
    owner: { tab: 'content', state: {
      device: { capabilities: { card } },
      status: { storage: { state, total_bytes: 100, free_bytes: 80 } },
      content: { core_version: 'fixture-core', core_verified: '2026-01-01', packages, incoming: null }
    } },
    t: key => labels[key], formatDay: String, formatBytes: String,
    el: (tag, attrs, children) => ({ tag, ...attrs, children }),
    card: (title, children) => ({ title, children }), facts: rows => rows,
    setTimeout(fn) { timers.push(fn); }
  });
  for (const file of ['admin-upload.js', 'admin-content.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  const panel = JSON.stringify(ui.PANELS.content());
  assert.ok(panel.includes(labels['content.core']) && panel.includes('fixture-core'));
  return { panel, labels, timers, ui };
}

for (const language of ['en', 'es']) {
  test(language + ' / no slot keeps the guide facts and offers no card operations', () => {
    for (const state of ['none', 'error', 'ok']) {
      const { panel, labels, timers } = content(language, 'no', state);
      assert.ok(panel.includes(labels['storage.unsupported']));
      assert.ok(panel.includes(labels['content.builtin']));
      assert.ok(!panel.includes(labels['storage.' + state]));
      assert.doesNotMatch(panel, /upload-file|upload-send|"scan"|progress|data-publish/);
      assert.equal(timers.length, 0);
    }
    const { ui } = content(language, 'no', 'none', [{ id: 'stale' }]);
    assert.doesNotThrow(() => ui.readLists());
  });

  test(language + ' / supported slot keeps distinct missing and unreadable states', () => {
    for (const state of ['none', 'error']) {
      const { panel, labels } = content(language, 'yes', state);
      assert.ok(panel.includes(labels['storage.' + state]));
      assert.ok(!panel.includes(labels['storage.unverified']));
      assert.match(panel, /"scan"/);
      assert.match(panel, /upload-file/);
    }
  });

  test(language + ' / unverified support leaves status and recovery available', () => {
    for (const state of ['none', 'error', 'ok']) {
      const { panel, labels, ui } = content(language, 'unverified', state);
      assert.ok(panel.includes(labels['storage.unverified']));
      assert.ok(!panel.includes(labels['storage.none']));
      assert.ok(!panel.includes(labels['content.scan']));
      assert.ok(panel.includes(labels.again));
      assert.match(panel, /"scan"/);
      assert.match(panel, /"id":"upload-send"[^}]*"disabled":true/);
      if (state === 'error') assert.ok(panel.includes(labels['storage.error']));
      assert.equal(panel.includes('progress'), state === 'ok');
      assert.equal(ui.packageRows()[0].text, labels[state === 'ok' ? 'content.empty' : 'content.unavailable']);
    }
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / cardless Content opens built-in guides without starting guest Wi-Fi', () => {
    const { ui, labels, timers } = content(language, 'no', 'none');
    const core = ui.PANELS.content()[0];
    const link = core.children.find(node => node.tag === 'a');
    assert.ok(link);
    assert.ok(link.text.includes(labels.guest_page) && link.text.includes(labels['content.core']));
    assert.equal(link.target, '_blank');
    assert.ok(link.rel.split(' ').includes('noopener'));
    assert.equal(link.on, undefined);
    assert.equal(timers.length, 0);
    const address = new URL(link.href, 'https://fixture.invalid/admin#content');
    assert.equal(address.origin, 'https://fixture.invalid');
    assert.equal(address.pathname, '/index.html');
    assert.ok(require('../tools/surfaces.json').guest.served_at.includes(address.pathname));
    assert.equal(address.search, '');

    const guest = vm.createContext({
      language, location: { hash: address.hash }, window: {}, media: () => ({}),
      document: { readyState: 'loading', addEventListener() {} },
      t: key => labels[key], el: (tag, attrs, children = []) => ({ tag, ...attrs, children })
    });
    for (const file of ['guest-data.js', 'guest-views.js', 'guest-main.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), guest);
    }
    guest.known.guides[language] = { guides: [{ id: 'demo', section: 'guides', title: 'Fixture' }] };
    const route = guest.readRoute();
    assert.equal(route.name, 'view');
    assert.equal(route.value, 'guides');
    assert.ok(guest.topicView(route.value).parts.some(part =>
      part.class === 'link-list' && part.children.some(item => item.href === '#guide=demo')));
  });
}
