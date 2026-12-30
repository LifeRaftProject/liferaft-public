'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Map place selection announces the place name without moving focus or zoom', () => {
  const places = [
    { name: { en: 'Ridge Mill' }, x: 20, y: 30 },
    { name: { en: 'Harbor Hall' }, x: 70, y: 60 }
  ];
  const nodes = [];
  let picture, focusCalls = 0;
  function el(tag, attrs, children) {
    const events = attrs.on || {};
    const node = {
      tag, children, disabled: false, ...attrs, style: {}, addEventListener(type, fn) { events[type] = fn; },
      emit(type) { events[type](); },
      setAttribute(key, value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; },
      insertBefore() {}, replaceChild() {}, scrollIntoView() {},
      focus() { focusCalls++; }
    };
    if (tag === 'img') picture = node;
    nodes.push(node);
    return node;
  }
  const guest = vm.createContext({
    el, document: { activeElement: null }, media: () => ({}), t: key => key, pick: title => title.en,
    packageDay: () => '',
    window: { print() {}, setTimeout() { return 1; }, clearTimeout() {} }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/guest-views.js'), 'utf8'), guest);
  const viewer = guest.mapViewer({ title: { en: 'Example Map' }, map: { places, area: { en: 'Fictional area' }, scale: '1:1', north: 'up' } }, 'content/example/map.png');
  const live = viewer.children.find(n => n && n.role === 'status' && n['aria-atomic'] === 'true');
  const sheet = nodes.find(n => n.class === 'map-sheet');
  const zoomIn = nodes.find(n => n.text === 'map.in');
  const zoomOut = nodes.find(n => n.text === 'map.out');
  const placeButtons = nodes.filter(n => n.class === 'link-card');
  assert.equal(placeButtons.length, 2);
  assert.ok(live, 'map must render a persistent status outside the hidden loading panel');
  assert.ok(placeButtons.every(n => n.tag === 'button' && n.disabled));
  assert.ok(!live.textContent, 'announcement region starts empty');
  assert.notEqual(live.hidden, true, 'announcement region is not hidden');
  picture.emit('load');
  assert.ok(placeButtons.every(n => !n.disabled));
  zoomIn.emit('click');
  assert.equal(sheet.style.width, '150%');
  const focusBefore = focusCalls;
  placeButtons[1].emit('click');
  assert.equal(live.textContent, 'map.places: Harbor Hall');
  const marker = nodes.find(n => n.class === 'map-marker');
  assert.equal(marker.hidden, false);
  assert.deepEqual([marker.style.left, marker.style.top], ['70%', '60%']);
  placeButtons[0].emit('click');
  assert.equal(live.textContent, 'map.places: Ridge Mill');
  assert.equal(sheet.style.width, '150%', 'selecting a place must not change zoom');
  assert.equal(zoomIn.disabled, false);
  assert.equal(zoomOut.disabled, false);
  assert.equal(focusCalls, focusBefore, 'selecting a place must not move focus');
  zoomOut.emit('click');
  assert.equal(sheet.style.width, '100%');
});

for (const failure of ['error', 'timeout']) {
  test('Map print waits for the current picture after ' + failure, () => {
    let picture, retry, print, deadline, prints = 0;
    function el(tag, attrs) {
      const events = attrs.on || {};
      const node = {
        disabled: false, ...attrs, style: {}, addEventListener(type, fn) { events[type] = fn; },
        emit(type) { events[type](); },
        setAttribute(key, value) { this[key] = value; },
        removeAttribute(key) { delete this[key]; },
        insertBefore() {}, replaceChild() {}
      };
      if (tag === 'img') picture = node;
      if (attrs['data-testid'] === 'map-file-retry') retry = node;
      if (attrs.text === 'guide.print') print = node;
      return node;
    }
    const guest = vm.createContext({
      el, document: {}, media: () => ({}), t: key => key, pick: title => title.en,
      window: { print() { prints++; }, setTimeout(fn) { deadline = fn; }, clearTimeout() {} }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/guest-views.js'), 'utf8'), guest);
    guest.mapViewer({ title: { en: 'Example Bay' } }, 'content/example/bay.png');
    const first = picture;
    const disabledInitially = print.disabled;
    if (failure === 'error') first.emit('error');
    else deadline();
    assert.equal(retry.hidden, false);
    assert.equal(print.disabled, true, 'no printable picture after a failed read');
    assert.equal(disabledInitially, true);
    retry.emit('click');
    first.emit('load');
    assert.equal(print.disabled, true, 'a late response must not enable print during retry');
    picture.emit('load');
    assert.equal(print.disabled, false);
    print.emit('click');
    assert.equal(prints, 1);
  });
}
