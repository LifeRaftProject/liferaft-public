'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

for (const lang of ['en', 'es']) {
  test(lang + ' / filter loaded owner notes locally across pages and reloads', async () => {
    const labels = require('../src/locales/admin.' + lang + '.json');
    const calls = [], nodes = {};
    const note = (id, text) => ({ id, text, time: null });
    const pages = [
      { notes: [note(3, 'Tent'), note(2, '<b>Puerta</b>')], older: 2 },
      { notes: [note(1, 'Puerta norte')], older: null },
      { notes: [note(4, 'Puerta sur')], older: null },
      { notes: [], older: null }
    ];
    function el(tag, attrs, children) {
      const node = { tag, ...attrs, textContent: attrs.text, children: [].concat(children || []),
        querySelector(key) { return this.children.find(n => '.' + n.class === key); },
        querySelectorAll(key) { assert.equal(key, '[data-note]'); return this.children.filter(n => n['data-note']); },
        focus() { ui.document.activeElement = this; }
      };
      if (node.id) nodes[node.id] = node;
      return node;
    }
    const ui = vm.createContext({
      document: {}, PANELS: {}, el, byId: id => nodes[id], formatNumber: String,
      card: (_, parts) => parts,
      sendForm: (_, parts) => parts, clear(n) { n.children = []; return n; },
      add(n, children) { n.children.push(...children); },
      t: (key, values) => (labels[key] || key).replace(/\{(\w+)\}/g, (_, k) => values[k]),
      send(method, url) { calls.push([method, url]); return Promise.resolve(pages.shift()); }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/owner-shared.js'), 'utf8'), ui);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/admin-plan.js'), 'utf8'), ui);
    const parts = ui.notesCard();
    const save = nodes['plan-save'];
    const warning = nodes[save['aria-describedby']];
    assert.ok(warning && parts.includes(warning));
    assert.ok(parts.indexOf(warning) < parts.findIndex(part => part.children?.includes(save)));
    assert.match(warning.text, lang === 'en' ? /supplies.*all saved notes.*unencrypted/i : /suministros.*todas las notas guardadas.*sin cifrar/i);
    assert.equal(calls.length, 0);
    await ui.loadNotes();
    const search = nodes['note-filter'], status = nodes['note-matches'];
    assert.ok(search);
    assert.equal(search.autocomplete, 'off');
    assert.equal(status.role, 'status');
    assert.equal(nodes['note-text'].maxlength, '160');
    nodes['note-text'].value = 'unsaved';
    const visible = () => nodes['note-items'].children.filter(n => !n.hidden).map(n => n['data-note']);
    const filter = value => { search.value = value; search.on.input(); };
    const row = nodes['note-items'].children[1];
    filter('  PUERTA ');
    assert.deepEqual(visible(), [2, 1]);
    assert.match(status.textContent, /2.*3/);
    filter('<b>');
    assert.deepEqual(visible(), [2]);
    assert.equal(row.querySelector('.notice-text').text, '<b>Puerta</b>');
    filter('.*');
    assert.deepEqual(visible(), []);
    assert.equal(status.textContent, labels['plan.notes.no_match']);
    nodes['note-reset'].on.click();
    assert.equal(ui.document.activeElement, search);
    assert.deepEqual(visible(), [3, 2, 1]);
    assert.equal(nodes['note-items'].children[1], row);
    assert.deepEqual(calls, [['GET', 'notes'], ['GET', 'notes-before/2']]);
    filter('norte');
    await ui.loadNotes();
    assert.deepEqual(visible(), []);
    filter('sur');
    assert.deepEqual(visible(), [4]);
    await ui.loadNotes();
    assert.equal(nodes['note-filters'].hidden, true);
    assert.equal(search.value, '');
    assert.equal(status.textContent, '');
    assert.equal(nodes['note-items'].children[0].text, labels['plan.notes.none']);
    assert.equal(nodes['note-text'].value, 'unsaved');
    assert.equal(calls.length, 4);

    // A confirmed clear finishes with a fresh read. Focus can move while it waits.
    for (const id of ['note-filter', 'note-reset', 'plan-save']) {
      pages.push({ notes: [note(5, 'Puerta')], older: null });
      await ui.loadNotes();
      filter('puerta');
      search.focus();
      let finish;
      pages.push({ notes: [], older: null }, new Promise(resolve => { finish = resolve; }));
      ui.askFirst = (_, prompt, button, confirm) => confirm();
      ui.press = (_, result) => result;
      ui.say = () => {};
      nodes['notes-clear'].on.click();
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(calls.slice(-2), [['DELETE', 'notes'], ['GET', 'notes']]);
      assert.equal(nodes['note-filters'].hidden, false);
      nodes[id].focus();
      finish({ notes: [], older: null });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(nodes['note-filters'].hidden, true);
      assert.equal(ui.document.activeElement, id === 'plan-save' ? nodes[id] : nodes['note-text']);
      assert.equal(nodes['note-text'].value, 'unsaved');
    }
  });
}
