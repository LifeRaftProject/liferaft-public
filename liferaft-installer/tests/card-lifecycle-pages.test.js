'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

test('start → card information → start never asks for a drive or stages a file', async () => {
  const requests = [];
  const node = tag => ({
    tag, children: [], append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }, focus() {},
    setAttribute() {}, addEventListener(name, fn) { this[name] = fn; }
  });
  const main = node('main');
  const all = n => typeof n === 'string' ? [] : [n, ...n.children.flatMap(all)];
  const text = n => typeof n === 'string' ? n : n.children.map(text).join(' ');
  const env = vm.createContext({
    window: {}, File: class {}, location: { hash: '#test' }, history: { replaceState() {} },
    sessionStorage: { setItem() {} }, scrollTo() {},
    document: { createElement: node, getElementById: id => id === 'main' ? main : node(id) },
    fetch: async url => {
      requests.push(url);
      return { ok: true, json: async () => ({ installer: 'fixture', boards: [] }) };
    }
  });
  for (const file of ['card.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../web', file), 'utf8'), env);
  }
  await new Promise(resolve => setImmediate(resolve));
  for (let visit = 0; visit < 2; visit++) {
    const entry = all(main).find(n => n.tag === 'button' && text(n).includes('Mini memory card availability'));
    assert.ok(entry);
    entry.click();
    assert.match(text(main), /writing is paused/);
    const controls = all(main).filter(n => ['button', 'input', 'select', 'a'].includes(n.tag));
    assert.deepEqual(controls.map(text), ['Back to the start']);
    controls[0].click();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(requests, ['/api/about', '/api/about', '/api/about']);
});
