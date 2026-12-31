'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, mount } = require('../web/static/rehearsal.js');

const pass = { result: 'pass', at: 100 };
const all = [pass, pass, pass];

test('a file check alone, missing observations and unfamiliar inputs cannot complete a rehearsal', () => {
  for (const rows of [[], [pass], [pass, pass, {result: 'unexpected', at: 100}]]) {
    assert.match(summarize('checked', rows, 100).message, /incomplete/);
  }
  for (const files of ['unknown', 'warning', undefined]) {
    assert.match(summarize(files, all, 100).message, /incomplete/);
  }
  assert.match(summarize('warning', all, 100).message, /missing or damaged/);
  assert.match(summarize('unknown', all, 100).message, /file check is still needed/);
});

test('observations expire at one hour or on a backwards clock', () => {
  assert.match(summarize('checked', all, 3600099).message, /You confirmed/);
  for (const now of [3600100, 99, NaN]) {
    assert.match(summarize('checked', all, now).message, /3 expired/);
  }
});

test('manual controls distinguish failed, uncertain and untested, expire and allow a fresh rehearsal', () => {
  let now = 100;
  const control = () => ({ addEventListener(event, fn) { this[event] = fn; } });
  const inputs = [control(), control(), control()], ages = [{}, {}, {}];
  const status = {}, button = control();
  const root = {
    hidden: true, dataset: { files: 'checked' },
    querySelectorAll: q => q === 'select' ? inputs : ages,
    querySelector: q => q === 'button' ? button : status
  };
  const render = mount(root, () => now);
  const choose = (i, value) => { inputs[i].value = value; inputs[i].change(); };
  assert.equal(root.hidden, false);
  assert.match(status.textContent, /3 not run/);
  choose(0, 'fail');
  choose(1, 'unknown');
  assert.match(status.textContent, /1 failed, 1 uncertain, 1 not run/);
  choose(0, 'pass');
  now += 100;
  choose(1, 'pass');
  choose(2, 'pass');
  assert.match(status.textContent, /You confirmed/);
  now = 3600100;
  render();
  assert.match(status.textContent, /2 confirmed, 1 expired/);
  assert.equal(inputs[0].value, 'none');
  now -= 100;
  render();
  assert.match(status.textContent, /1 expired/);
  choose(0, 'pass');
  assert.match(status.textContent, /2 not run/);
  choose(1, 'pass');
  choose(2, 'pass');
  assert.match(status.textContent, /You confirmed/);
  choose(1, 'fail');
  choose(1, 'pass');
  assert.equal(inputs[2].value, 'none');
  assert.match(status.textContent, /1 not run/);
  choose(2, 'pass');
  assert.match(status.textContent, /You confirmed/);
  button.click();
  assert.match(status.textContent, /3 not run/);
  assert.ok(ages.every(age => age.textContent === ''));
});
