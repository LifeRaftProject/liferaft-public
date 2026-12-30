'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const [language, automatic, hidden, checking] of [
  ['en', 'Packages without approval stay private. Previously approved, unchanged copies can be published again automatically after the Mini checks every file.', /not shared/i, /approved.*checking/i],
  ['es', 'Los paquetes sin aprobar siguen siendo privados. Las copias aprobadas anteriormente que no hayan cambiado pueden volver a publicarse automáticamente cuando la Mini haya comprobado todos los archivos.', /sin compartir/i, /aprobado.*comprobando/i]
]) {
  test(language + ' / Content distinguishes changed, approved and published copies', () => {
    const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/owner.' + language), ...require('../src/locales/admin.' + language) };
    const copy = { id: 'fixture', version: '1.0.0', title: { en: 'Demo' }, publisher: 'Fixture',
      created: '2026-01-01', files: 3, checked_files: 1, size_bytes: 80, signature: 'valid' };
    const content = { core_version: 'fixture', core_verified: copy.created, packages: [], incoming: null };
    const storage = { state: 'ok', total_bytes: null, free_bytes: null };
    const ui = vm.createContext({
      window: {}, TEXT: { [language]: labels }, PANELS: {}, checkProblem: null, checkBusy: false,
      owner: { state: { device: { capabilities: { card: 'yes' } }, status: { storage }, content } },
      card: (title, children) => ({ title, children }), facts() {}, setTimeout() {}
    });
    for (const file of ['base.js', 'admin-upload.js', 'admin-content.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
    }
    ui.language = language;
    ui.el = (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []) });
    ui.say = () => {};
    const walk = node => node ? [node, ...node.children.flatMap(walk)] : [];
    const panel = () => ui.PANELS.content().flatMap(walk);
    for (const state of ['changed', 'checking', 'public', 'private']) {
      content.packages = [{ ...copy, state, manifest_sha256: (state === 'changed' ? 'b' : 'a').repeat(64) }];
      const nodes = panel();
      const tag = nodes.find(n => n.class === 'tag state-' + state).text;
      if (state === 'changed') assert.match(tag, hidden);
      if (state === 'checking') { assert.match(tag, checking); assert.match(tag, /1\/3/); }
      if (state === 'public' || state === 'private') assert.equal(tag, labels['state.' + state]);
      assert.equal(nodes.some(n => n['data-publish']), state === 'changed' || state === 'private');
      assert.equal(nodes.some(n => n['data-withdraw']), state === 'checking' || state === 'public');
      assert.equal(nodes.find(n => n.text === labels['content.text'])?.text, automatic);
    }
    content.packages = [];
    storage.state = 'error';
    assert.ok(panel().some(n => n.text === labels['storage.error']));
    assert.ok(!panel().some(n => n['data-publish'] || n['data-withdraw']));
  });
}
