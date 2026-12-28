'use strict';
/* Portable source-level test of the ordinary Supplies read/empty/error UI.
   The only requests are queued synthetic GET results, never a device. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const src = name => fs.readFileSync(path.join(__dirname, '../src/js', name), 'utf8');
const locale = Object.fromEntries(['en','es'].map(id => [id, Object.assign({}, ...['common','admin'].map(surface => JSON.parse(fs.readFileSync(path.join(__dirname, '../src/locales', surface + '.' + id + '.json'), 'utf8'))))]));
class Node {
  constructor(tag, text = '') { this.tagName = tag; this.children = []; this.attrs = {}; this.events = {}; this.text = text; }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(text) { this.text = String(text); this.children = []; }
  appendChild(child) { this.children.push(child); return child; }
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); }
  setAttribute(key, val) { this.attrs[key] = val; }
  addEventListener(type, fn) { this.events[type] = fn; }
  click() { assert.equal(typeof this.events.click, 'function'); this.events.click(); }
}
function fixture(lang) {
  const queued = [], panels = {}, document = {
    createElement: tag => new Node(tag), createTextNode: text => new Node('#text', text),
    getElementById: id => panels[id] || null
  };
  const context = vm.createContext({ document, window: {}, TEXT: locale, PANELS: {},
    send: (method, route, body, schema) => {
      assert.deepEqual([method, route, body, schema], ['GET','supplies',undefined,'admin-supplies.json']);
      return new Promise((resolve, reject) => queued.push({ resolve, reject }));
    },
    explain: problem => problem.message
  });
  vm.runInContext(src('base.js'), context);
  vm.runInContext(src('owner-shared.js'), context);
  vm.runInContext(src('admin-plan.js'), context);
  context.language = lang;
  function open() {
    const items = panels['supply-items'] = new Node('div');
    items.appendChild(context.el('p', {text: context.t('loading')}));
    const message = panels['supply-message'] = new Node('p', 'Existing action status');
    return {items, message};
  }
  const initial = open();
  const problem = { message: 'Fictional list read failed' };
  function reply(i, list = []) { queued[i].resolve({ supplies: list }); }
  function fail(i) { queued[i].reject(problem); }
  return { context, queued, initial, open, reply, fail, problem, close: () => { delete panels['supply-items']; delete panels['supply-message']; } };
}
const sample = { id: 'u-1', name: 'Sample item', unit: 'pieces', have: 25, use: 0, counted: null };
const settle = () => new Promise(resolve => setImmediate(resolve));
function retryButton(items) { return items.children.find(node => node.tagName === 'button'); }
for (const lang of ['en','es']) {
  test(`supplies ${lang}: first read failure is a list-local alert and explicit retry recovers`, async () => {
    const f = fixture(lang), {context:c, initial:{items,message}} = f;
    const load = c.loadSupplies(); f.fail(0); await load;
    assert.equal(items.children[0].attrs.role, 'alert');
    assert.equal(items.children[0].textContent, f.problem.message);
    assert.ok(!items.textContent.includes(c.t('loading')));
    assert.ok(!items.textContent.includes(c.t('plan.none')));
    assert.equal(message.textContent,'Existing action status');
    const retry = retryButton(items);
    assert.ok(retry); assert.equal(retry.attrs.type,'button'); assert.equal(retry.textContent,c.t('again'));
    retry.click();
    assert.equal(items.children[0].attrs.role,'status');
    assert.equal(items.textContent,c.t('loading'));
    assert.equal(f.queued.length,2);
    f.reply(1,[sample]); await settle();
    assert.equal(items.children[0].attrs['data-supply'],sample.id);
    assert.ok(items.textContent.includes(sample.name)); assert.ok(items.textContent.includes(c.formatNumber(2.5,1)+' pieces'));
    assert.equal(retryButton(items),undefined);
    assert.equal(message.textContent,'Existing action status');
  });
  test(`supplies ${lang}: authoritative empty result remains an empty list rather than error`, async () => {
    const f = fixture(lang), c=f.context;
    const load=c.loadSupplies(); f.reply(0); await load;
    assert.equal(f.initial.items.textContent,c.t('plan.none'));
    assert.equal(retryButton(f.initial.items),undefined);
    assert.equal(f.initial.message.textContent,'Existing action status');
  });
  test(`supplies ${lang}: stale read failure after newer list success cannot show error`,async()=>{
    const f=fixture(lang),c=f.context, old=c.loadSupplies(), latest=c.loadSupplies();
    f.reply(1,[sample]);await latest;
    const snapshot=f.initial.items.textContent;
    f.fail(0);await old;
    assert.equal(f.initial.items.textContent,snapshot);
    assert.equal(f.initial.message.textContent,'Existing action status');
    assert.equal(f.queued.length,2);
  });
  test(`supplies ${lang}: no absent-panel read`,async()=>{
    const f=fixture(lang),c=f.context; f.close();
    const load=c.loadSupplies();
    // Settle the old implementation too, so the negative test never hangs.
    if (f.queued.length) { f.reply(0); }
    await load;
    assert.equal(f.queued.length,0);
  });
  test(`supplies ${lang}: leaving and reopening panel ignores old failure`,async()=>{
    const f=fixture(lang),c=f.context, first=c.loadSupplies();
    f.close();const reopened=f.open();f.fail(0);await first;
    assert.equal(reopened.items.textContent,c.t('loading'));
    assert.equal(reopened.message.textContent,'Existing action status');
  });
  test(`supplies ${lang}: old successful reply cannot fill a replacement panel`,async()=>{
    const f=fixture(lang),c=f.context, first=c.loadSupplies(), again=f.open();
    f.reply(0,[sample]);await first;
    assert.equal(again.items.textContent,c.t('loading'));
    assert.equal(again.message.textContent,'Existing action status');
  });
  test(`supplies ${lang}: replaced retry button cannot launch another read`,async()=>{
    const f=fixture(lang),c=f.context,first=c.loadSupplies();
    f.fail(0);await first;const retry=retryButton(f.initial.items);assert.ok(retry);
    const latest=c.loadSupplies();f.reply(1,[sample]);await latest;
    retry.click();
    assert.equal(f.queued.length,2);
    assert.ok(f.initial.items.textContent.includes(sample.name));
  });
  test(`supplies ${lang}: failed current reload does not leave stale editable list or overwrite action status`,async()=>{
    const f=fixture(lang),c=f.context,first=c.loadSupplies();
    f.reply(0,[sample]);await first;
    const reload=c.loadSupplies();f.fail(1);await reload;
    assert.ok(!f.initial.items.textContent.includes(sample.name));
    assert.equal(f.initial.items.children[0].attrs.role,'alert');
    assert.equal(retryButton(f.initial.items).textContent,c.t('again'));
    assert.equal(f.initial.message.textContent,'Existing action status');
  });
}
