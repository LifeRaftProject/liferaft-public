'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function fixture() {
  const timers = new Map(), events = {}, calls = [];
  const on = (name, callback) => { events[name] = callback; };
  let now = 10000;
  const context = vm.createContext({
    document: { hidden: false, readyState: 'loading', addEventListener: on },
    window: { addEventListener: on, navigator: { connection: { addEventListener: on } } },
    location: { hash: '' }, Date: { now: () => now },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(id) { timers.delete(id); },
    call(method, url) { calls.push([method, url]); return Promise.reject({kind: 'timeout'}); },
    keep: { get() { return null; } }
  });
  for (const file of ['guest-data.js','guest-main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/js',file),'utf8'),context);
  }
  return { context, calls, events, timers, tick(ms) { now += ms; },
    async fire() {
      assert.equal(timers.size,1);
      const [fn, ms] = timers.entries().next().value;
      timers.delete(fn);
      now += ms;
      await fn();
    } };
}

test('read retries ramp up, cap at a minute and stop while hidden', async () => {
  const f = fixture();
  await f.context.refresh();
  for (const ms of [2000,4000,6000,10000,20000,40000,60000,60000]) {
    assert.deepEqual([...f.timers.values()],[ms]);
    await f.fire();
  }
  assert.ok(f.calls.every(([method,url]) => method === 'GET' && url === f.context.CATALOG));
  f.context.document.hidden = true;
  await f.fire();
  assert.equal(f.timers.size,0);
});

test('resume coalesces connection changes and does not replay a form', async () => {
  const f = fixture(), c = f.context;
  c.watchGuestConnection();
  c.known.state = 'live'; c.known.receivedAt = 10000;
  f.events.focus();
  f.events.pageshow({persisted:false});
  assert.equal(f.timers.size,0);
  f.tick(6000);
  f.events.focus(); f.events.change(); f.events.change();
  await f.fire();
  assert.deepEqual(f.calls,[['GET',c.CATALOG]]);
  f.events.change(); f.events.focus();
  assert.deepEqual([...f.timers.values()],[2000], 'signal changes must not loop after failure');
  c.document.hidden = true;
  f.events.visibilitychange();
  f.events.change(); f.events.focus();
  assert.equal(f.timers.size,0);
  c.document.hidden = false;
  c.known.catalogLoading = true;
  f.events.change();
  assert.equal(f.timers.size,0);
  c.known.catalogLoading = false;
  await f.events.pageshow({persisted:true});
  assert.deepEqual(f.calls,[['GET',c.CATALOG],['GET',c.CATALOG]]);
});
