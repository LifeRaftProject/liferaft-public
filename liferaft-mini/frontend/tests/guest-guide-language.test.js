'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('guide links follow the available document while the category stays in Spanish', () => {
  const document = {
    readyState: 'loading', documentElement: { lang: 'es' }, addEventListener() {},
    createElement(tag) {
      return { tag, children: [], setAttribute(name, value) { this[name] = value; },
        appendChild(child) { this.children.push(child); } };
    }
  };
  const ui = vm.createContext({ window: {}, document, location: { hash: '#view=guides' },
    TEXT: { es: { ...require('../src/locales/common.es.json'), ...require('../src/locales/guest.es.json') } } });
  const files = ['base.js', 'guest-data.js', 'guest-views.js', 'guest-main.js'];
  vm.runInContext(files.map(file => fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8')).join('\n'), ui);
  ui.language = 'es';
  const guide = (language, title, summary) => ({ language, guides: [{ id: 'units', section: 'reference', title, summary }] });
  ui.known.guides.en = guide('en', 'Units', 'Length');
  function check(lang, title, summary) {
    const group = ui.topicView(ui.readRoute().value).parts.find(node => node.tag === 'details');
    assert.equal(group.children[0].textContent, 'Consulta (1)');
    const topic = ui.topicView('reference');
    assert.equal(topic.title, 'Consulta');
    for (const list of [group.children[1], topic.parts[0]]) {
      const link = list.children[0];
      assert.equal(link.href, '#guide=units');
      assert.equal(link.lang || document.documentElement.lang, lang);
      assert.deepEqual(link.children[0].children.map(node => node.textContent), [title, summary]);
    }
  }
  check('en', 'Units', 'Length');
  ui.known.guides.es = guide('es', 'Unidades', 'Longitud');
  check('es', 'Unidades', 'Longitud');
});
