'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const source = readFileSync(join(__dirname, '../web/static/owner.js'), 'utf8');
const block = source.slice(source.indexOf('// The share list:'));

class Element {
  constructor(attrs = {}, children = []) {
    this.attrs = attrs;
    this.dataset = Object.fromEntries(Object.entries(attrs).filter(([k]) => k.startsWith('data-')).map(([k,v]) => [k.slice(5),v]));
    this.children = children;
    for (const c of children) c.parent = this;
    this.checked = false;
    this.handlers = {};
  }
  hasAttribute(name) { return Object.hasOwn(this.attrs, name); }
  matches(selector) {
    const m = selector.match(/^(select)?\[([^=\]]+)(?:=([^\]]+))?\]$/);
    return !!m && (!m[1] || this.attrs.tag === 'select') && this.hasAttribute(m[2]) && (m[3] === undefined || this.attrs[m[2]] === m[3]);
  }
  querySelectorAll(selector) {
    return this.children.flatMap(c => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector); }
  addEventListener(name, f) { this.handlers[name] = f; }
}
const el = (attrs, children) => new Element(attrs, children);
function fixture(viSelected = true) {
  const box = (language, checked, review = false) => {
    const b = el({ name: 'item', 'data-language': language, ...(review ? {'data-review':''} : {}) });
    b.checked = checked;
    return b;
  };
  const en = box('en', false), es = box('es', true), vi = box('vi', viSelected), review = box('en', false, true);
  const row = el({'data-row':'','data-guide':''}, [
    el({'data-topic-control':''}, [el({'data-topic-toggle':''}), el({'data-topic-status':''})]),
    el({'data-editions':''}, [el({'data-fallback-title':''}), el({'data-edition-status':''}), en,es,vi,review])
  ]);
  const app = box('',false,true), regular = box('',false);
  const appRow = el({'data-row':''}, [app,regular]);
  const tick = el({'data-set':'1'}), untick = el({'data-set':''});
  const group = el({'data-group':'','data-label':'entries'}, [
    el({'data-tally':''}), el({'data-all':''}, [tick,untick]), row, appRow
  ]);
  const language = el({tag:'select','data-language':''}); language.value = '';
  const share = el({}, [el({'data-language-controls':''}, [language]), group, el({'data-count':''})]);
  const selected = () => [en, es, vi, review, app, regular].map(b => b.checked);
  runInNewContext(block, { document: {getElementById: () => share}, all: (selector,root) => root.querySelectorAll(selector) });
  const change = target => share.handlers.change({target});
  const click = target => share.handlers.click({target});
  return {en,es,vi,review,app,regular,row,group,tick,untick,language,share,selected,change,click,toggle:row.querySelector('[data-topic-toggle]')};
}
test('loading and language preference preserve Spanish-only and other selected editions', () => {
  const f = fixture();
  assert.deepEqual(f.selected(), [false,true,true,false,false,false]);
  assert.equal(f.toggle.indeterminate, true);
  f.language.value = 'es'; f.change(f.language);
  assert.equal(f.toggle.checked, true);
  assert.deepEqual(f.selected(), [false,true,true,false,false,false]);
  f.language.value = 'am'; f.change(f.language);
  assert.equal(f.toggle.disabled, true);
  assert.deepEqual(f.selected(), [false,true,true,false,false,false]);
});
test('Spanish-only selection remains exact on initial load and no-op choice', () => {
  const f = fixture(false);
  assert.deepEqual(f.selected(), [false,true,false,false,false,false]);
  f.language.value = 'es'; f.change(f.language);
  assert.deepEqual(f.selected(), [false,true,false,false,false,false]);
});
test('native checkbox change (including keyboard) acts only on chosen language', () => {
  const f = fixture();
  f.language.value = 'es'; f.change(f.language);
  f.toggle.checked = false; f.change(f.toggle);
  assert.deepEqual(f.selected(), [false,false,true,false,false,false]);
  f.language.value = 'en'; f.change(f.language);
  f.toggle.checked = true; f.change(f.toggle);
  assert.deepEqual(f.selected(), [true,false,true,false,false,false]);
  assert.equal(f.toggle.checked,false);
  assert.equal(f.toggle.indeterminate,true);
});
test('group bulk selection skips review choices; all-language untick clears only existing boxes', () => {
  const f = fixture();
  f.click(f.tick);
  assert.deepEqual(f.selected(), [true,true,true,false,false,true]);
  f.click(f.untick);
  assert.deepEqual(f.selected(), [false,false,false,false,false,false]);
});
test('individual edition remains available; summary separates partial and full topics', () => {
  const f = fixture();
  f.review.checked = true; f.change(f.review);
  assert.equal(f.review.checked,true);
  assert.match(f.group.querySelector('[data-tally]').textContent,/0 fully ticked · 1 partial of 2 entries/);
  f.en.checked = true; f.change(f.en);
  assert.match(f.group.querySelector('[data-tally]').textContent,/1 fully ticked · 0 partial of 2 entries/);
});
test('a review-only gap stays mixed and the next topic click can clear eligible choices', () => {
  const f = fixture();
  f.click(f.tick);
  assert.equal(f.toggle.checked, false);
  assert.equal(f.toggle.indeterminate, true);
  assert.match(f.row.querySelector('[data-topic-status]').textContent, /3 of 4/);
  assert.match(f.row.querySelector('[data-topic-status]').textContent, /3 of 3 eligible ticked · 1 for individual review/);
  f.toggle.checked = true; f.toggle.indeterminate = false;
  f.change(f.toggle);
  assert.deepEqual(f.selected().slice(0,4), [false,false,false,false]);
  f.review.checked = true; f.change(f.review);
  assert.equal(f.toggle.indeterminate, true);
  f.toggle.checked = true; f.change(f.toggle);
  assert.equal(f.toggle.checked, true);
  assert.equal(f.toggle.indeterminate, false);
});
