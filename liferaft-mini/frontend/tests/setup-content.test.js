'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

for (const lang of ['en', 'es']) {
  for (const storage of ['ok', 'none', 'error']) {
    test(lang + ' / welcome explains optional content locally with storage ' + storage, () => {
      const labels = require('../src/locales/setup.' + lang + '.json');
      const ui = vm.createContext({
        document: { addEventListener() {} }, formatTime: String, t: key => labels[key],
        el(tag, attrs, children) { return { tag, ...attrs, children: [].concat(children || []), addEventListener() {} }; },
        call() { assert.fail('setup help must be local'); }
      });
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/setup-main.js'), 'utf8'), ui);
      ui.device = { storage, device: { board: 'fixture', label: 'ABCD', firmware: '1.0.0' } };
      const page = ui.VIEWS.welcome();
      assert.ok(page.find(n => n.tag === 'dl').children.some(n => n.text === labels['setup.card.' + storage]));
      const panels = page.filter(n => n.tag === 'details');
      assert.equal(panels[0].children[0].text, labels['setup.profile']);
      const help = panels[1];
      assert.ok(help);
      assert.equal(help.children[0].tag, 'summary');
      assert.ok(help.children.every(n => ['summary', 'p'].includes(n.tag) && n.text && !n.href && !n.on));
      const words = help.children.map(n => n.text).join(' ');
      assert.match(words, /Full Hub/);
      assert.match(words, lang === 'en' ? /built-in guides/i : /guías incluidas/i);
      if (storage === 'ok') {
        for (const label of ['.lrpack', 'PDF', 'TXT', 'EPUB', 'MP3', 'MP4']) assert.ok(words.includes(label));
        assert.match(words, lang === 'en' ? /space.*private.*Publish.*permission/ : /espacio.*privados.*Publicar.*permiso/);
      } else {
        assert.doesNotMatch(words, /lrpack|Publish|Publicar/);
        assert.match(words, lang === 'en' ? /supported card slot/ : /ranura compatible/);
      }
      assert.equal(ui.step, 0);
    });
  }
}
