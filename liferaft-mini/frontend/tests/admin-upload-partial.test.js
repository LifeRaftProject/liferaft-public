'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

for (const language of ['en', 'es']) {
  test('Paused package shows the remaining difference and keeps Continue available in ' + language, () => {
    const incoming = { state: 'partial', title: { en: 'Town' }, id: 'town', version: '1.0.0', received: 1999999, total: 2000000 };
    const ui = vm.createContext({
      window: {}, TEXT: { [language]: require('../src/locales/admin.' + language + '.json') },
      owner: { state: { content: { incoming, packages: [] } } }
    });
    for (const file of ['base.js', 'admin-upload.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
    }
    ui.language = language;
    const nodes = {};
    ui.el = (tag, attrs) => { if (attrs.id) nodes[attrs.id] = attrs; return attrs; };
    ui.toSend = { manifest: { id: incoming.id, version: incoming.version, title: incoming.title }, file: { size: incoming.total } };
    ui.incomingParts();
    const notice = nodes['upload-unfinished'].text;
    for (const value of [incoming.received, incoming.total]) {
      const exact = ui.formatNumber(value) + ' B';
      assert.ok(notice.includes(exact), notice);
      assert.ok(ui.uploadProgressText(incoming.received, incoming.total, 0).includes(exact));
    }
    assert.equal(nodes['upload-send'].textContent, ui.t('upload.go_on'));
    assert.equal(nodes['upload-send'].disabled, false);
    incoming.received = 1000000;
    ui.incomingParts();
    assert.ok(nodes['upload-unfinished'].text.includes('1 MB'));
  });
}
