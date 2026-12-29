'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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
