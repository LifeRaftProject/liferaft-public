'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/js/guest-views.js'), 'utf8');

for (const lang of ['en', 'es']) {
  const labels = { ...require('../src/locales/common.' + lang), ...require('../src/locales/guest.' + lang) };
  test(lang + ' / Wi-Fi help separates built-in tasks from optional owner resources', () => {
    const ui = vm.createContext({
      document: {}, window: {}, media: () => ({}), CONFIG: { portalCode: 'fixture.svg' }, t: key => labels[key],
      el: (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []) })
    });
    vm.runInContext(source, ui);
    const walk = node => [node, ...node.children.flatMap(walk)];
    const text = node => walk(node).map(n => n.text).join(' ');
    for (const [state, storage] of [['none'], ['live', 'none'], ['live', 'error'], ['saved', 'ok'], ['live', 'ok']]) {
      ui.known = { state, catalog: storage ? { content: { storage }, packages: [] } : null };
      const page = ui.topicView('bookmark').parts.flatMap(walk);
      const how = page.find(n => n.id === 'how');
      assert.match(text(how), lang === 'en' ? /without a card/ : /sin tarjeta/);
      const links = page.filter(n => n.href);
      assert.deepEqual(Array.from(links, n => n.href), ['offline.html', 'offline.html', '#view=first_aid', '#view=downloads']);
      assert.equal(links[2].text, labels['topic.first_aid']);
      assert.equal(links[3].text, labels['topic.downloads']);
      const more = page.find(n => n.tag === 'details');
      assert.equal(more.children[0].tag, 'summary');
      assert.match(text(more), lang === 'en' ? /Owners.*image maps.*supported card slot/ : /Propietarios.*mapas en formato de imagen.*ranura compatible/);
      assert.match(text(more), /ZIM.*Full Hub.*Kolibri/);
      assert.ok(!walk(more).some(n => n.on || n.href || n.tag === 'input'));
      assert.ok(page.some(n => n.text === labels['bookmark.problem4']));
    }
  });
}
