'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function page(language) {
  const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/admin.' + language) };
  const ui = vm.createContext({
    document: { addEventListener() {} }, window: {}, CONFIG: { pages: { setup: 'setup' } },
    TEXT: { en: labels, [language]: labels }, LRSchema: require('../../../liferaft-shared/js/schema'),
    SCHEMAS: require('../../../liferaft-shared/js/load-schemas').readAll(), clearTimeout() {}
  });
  for (const file of ['base.js', 'client.js', 'admin-main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  const requests = [], nodes = { panel: {}, tabs: {}, 'sign-out': {} };
  Object.assign(ui, {
    language, el: (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []) }),
    byId: id => nodes[id], clear(node) { node.children = []; return node; },
    add(node, child) { node.children.push(child); }, field() { return ui.el('input'); },
    call(method, url) {
      requests.push([method, url]);
      return requests.length === 1 ? Promise.reject(ui.failure) : Promise.resolve({ signed_in: false });
    }
  });
  const walk = node => node ? [node, ...node.children.flatMap(walk)] : [];
  return { ui, labels, requests, nodes, panel: () => walk(nodes.panel) };
}

for (const language of ['en', 'es']) {
  for (const kind of ['refused', 'offline', 'timeout']) {
    test(language + ' / ' + kind + ' offers owner Wi-Fi guidance and retries only the session read', async () => {
      const { ui, requests, nodes, panel, labels } = page(language);
      ui.failure = kind === 'refused' ? new ui.Problem(kind, 404, { error: 'not_found' }) : new ui.Problem(kind);
      ui.begin();
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(!panel().some(n => n.href || n.tag === 'input' || n.tag === 'form'));
      assert.ok(nodes.tabs.hidden && nodes['sign-out'].hidden);
      if (kind === 'timeout') assert.ok(panel().some(n => n.text === labels['problem.timeout']));
      const hint = panel().find(n => n['data-i18n'] === 'admin.owner_wifi');
      assert.match(hint?.text || '', language === 'en' ? /owner Wi-Fi/ : /Wi-Fi del dueño/);
      assert.match(hint.text, language === 'en' ? /guest Wi-Fi/i : /Wi-Fi de invitados/i);
      assert.equal(panel().some(n => n['data-i18n'] === 'admin.first_setup'), kind === 'refused');
      const retry = panel().find(n => n.tag === 'button' && n.text === labels.again);
      assert.equal(requests.length, 1);
      retry.on.click();
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(requests, Array(2).fill(['GET', '/api/v1/admin/session']));
      assert.ok(panel().some(n => n.id === 'sign-in-form'));
      assert.equal(ui.owner.state, null);
    });
  }

  test(language + ' / unrecognized response retains its warning without opening setup or sign-in', async () => {
    const { ui, panel, labels, requests } = page(language);
    ui.failure = new ui.Problem('invalid', 200);
    ui.begin();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(panel().some(n => n.role === 'status' && n.text === labels['problem.invalid']));
    assert.ok(!panel().some(n => n.href || n.tag === 'input' || n.tag === 'form'));
    assert.deepEqual(requests, [['GET', '/api/v1/admin/session']]);
  });
}
