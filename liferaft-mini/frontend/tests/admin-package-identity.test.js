'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const language of ['en', 'es']) {
  test(language + ' / equal titles and versions have distinct package rows, controls and removal prompts', () => {
    const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/owner.' + language), ...require('../src/locales/admin.' + language) };
    const packages = ['a', 'b'].map(suffix => ({
      id: 'demo-' + 'x'.repeat(34) + suffix, version: '1.0.0', title: { en: 'Town', es: 'Pueblo' },
      publisher: 'Fixture', created: '2026-01-01', state: 'private', signature: 'valid',
      manifest_sha256: suffix.repeat(64), files: 1, checked_files: 1, size_bytes: 100
    }));
    const ui = vm.createContext({ window: {}, document: {}, TEXT: { [language]: labels }, PANELS: {},
      owner: { state: { device: { capabilities: { card: 'yes' } }, content: { packages } } }
    });
    for (const file of ['base.js', 'owner-shared.js', 'admin-upload.js', 'admin-content.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
    }
    const walk = n => n ? [n, ...n.children.flatMap(walk)] : [];
    Object.assign(ui, { language,
      el: (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []), querySelector: () => ({ focus() {} }) }),
      clear(n) { n.children = []; return n; }, add(n, child) { n.children.push(child); }
    });
    for (const [state, action] of [['private', 'publish'], ['public', 'withdraw']]) {
      packages.forEach(one => { one.state = state; });
      const rows = ui.packageRows();
      assert.equal(rows.length, 2);
      rows.forEach((row, i) => {
        const one = packages[i];
        const heading = walk(row).find(n => n.tag === 'h3').text;
        assert.ok(heading.includes(one.title[language]) && heading.includes(one.version));
        assert.ok(heading.includes(one.id));
        for (const key of [action, 'delete']) {
          const button = walk(row).find(n => n['data-' + key] === one.id);
          assert.equal(button['aria-label'], labels['content.' + key] + ' ' + heading);
          if (key === 'delete') button.on.click();
        }
        const prompt = walk(row).find(n => n.role === 'alertdialog');
        assert.ok(prompt['aria-label'].includes(heading));
        assert.equal(prompt['aria-label'], prompt.children[0].text);
        assert.match(prompt['aria-label'], language === 'en' ? /copies.*already saved/i : /copias.*ya guardaron/i);
      });
    }
    packages[0].state = 'private';
    packages[0].signature = 'invalid';
    assert.ok(!walk(ui.packageRows()[0]).some(n => n['data-publish']));
  });
}
