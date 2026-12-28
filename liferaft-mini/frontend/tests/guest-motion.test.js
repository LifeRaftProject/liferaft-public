'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

function load(window, document = {}) {
  const context = vm.createContext({ window, document });
  for (const file of ['base.js', 'guest-views.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), context);
  }
  return context;
}

test('guest views load when the browser has no matchMedia', () => {
  const guest = load({});
  assert.equal(guest.pictureMotion.matches, false);
  assert.equal(typeof guest.stepPicture, 'function');
  assert.equal(typeof guest.guideParts, 'function');
});

for (const legacy of [false, true]) test('motion changes stop drawings using ' + (legacy ? 'the older listener' : 'the change event'), () => {
  let change;
  const picture = { matches: false };
  if (legacy) picture.addListener = listener => { change = listener; };
  else picture.addEventListener = (event, listener) => {
    assert.equal(event, 'change');
    change = listener;
  };
  let paused = false, time = 12;
  const svg = { pauseAnimations: () => { paused = true; }, setCurrentTime: value => { time = value; } };
  const button = { textContent: '', parentNode: { querySelector: () => svg } };
  const context = load({ matchMedia: query => query === '(prefers-reduced-motion: reduce)' ? picture : { matches: false } }, { querySelectorAll: () => [button] });
  context.TEXT = { en: { 'guide.picture.play': 'Play' } };
  assert.equal(typeof change, 'function');
  change({ matches: false });
  assert.equal(paused, false);
  assert.equal(time, 12);
  change({ matches: true });
  assert.equal(paused, true);
  assert.equal(time, 0);
  assert.equal(button.textContent, 'Play');
  change({ matches: false });
  assert.equal(paused, true, 'changing back does not resume the drawing');
  assert.equal(time, 0);
});
