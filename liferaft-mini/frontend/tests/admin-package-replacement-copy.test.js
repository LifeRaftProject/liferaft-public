'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/js/admin-upload.js'), 'utf8');

for (const lang of ['en', 'es']) {
  test(lang + ' / matching package IDs warn about replacement without promising an upgrade', () => {
    const labels = require('../src/locales/admin.' + lang);
    const nodes = {};
    const installed = { id: 'orchard', version: '2.0.0', state: 'public' };
    const ui = vm.createContext({
      owner: { state: { content: { incoming: null, packages: [installed] } } },
      el(tag, attrs) { if (attrs.id) nodes[attrs.id] = attrs; return attrs; },
      t: (key, values) => labels[key].replace(/\{(\w+)\}/g, (_, k) => values[k]),
      pick: title => title.en, formatBytes: String,
      send() { assert.fail('selection must not send or publish'); }
    });
    vm.runInContext(source, ui);
    function select(id, version) {
      ui.toSend = { manifest: { id, version, title: { en: 'Orchard' }, files: [] }, file: { size: 1234 } };
      ui.incomingParts();
      assert.equal(nodes['upload-send'].disabled, false);
      return nodes['upload-chosen'].textContent;
    }
    const warning = lang === 'en' ? /same package ID.*2\.0\.0.*may replace/i : /mismo ID.*2\.0\.0.*puede reemplazar/i;
    for (const version of ['1.0.0', '2.0.0', '3.0.0']) {
      assert.match(select('orchard', version), warning);
    }
    assert.doesNotMatch(select('other', '2.0.0'), warning);
    const refused = code => ui.uploadProblem({ kind: 'refused', code });
    assert.match(refused('conflict'), lang === 'en' ? /manifest.*sharing status/i : /manifiesto.*publicación/i);
    assert.match(refused('damaged'), /\.lrpack.*ZIP/);
    assert.match(labels['upload.other_product'], /\.lrpack/);
    assert.equal(installed.state, 'public');
  });
}
