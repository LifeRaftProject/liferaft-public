'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/js/client.js'), 'utf8');

function harness(fetcher, controller) {
  const timers = new Map(); let next = 0;
  const requests = [];
  const context = vm.createContext({
    LRSchema: { create: () => ({isValid: () => true}) }, SCHEMAS: {},
    window: {AbortController: controller}, AbortController: controller,
    setTimeout: (fn) => { timers.set(++next, fn); return next; },
    clearTimeout: (id) => timers.delete(id),
    fetch: (...args) => { requests.push(args); return fetcher(...args); },
  });
  vm.runInContext(source, context);
  return { call: context.call, requests, timers, expire: () => {
    for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
  }};
}
const flush = () => new Promise(resolve => setImmediate(resolve));
async function outcome(promise) {
  let actual = 'pending';
  promise.then(data => { actual = data; }, error => { actual = error.kind; });
  await flush();
  return actual;
}
async function main() {
  // A legacy browser can still use Fetch, but lacks AbortController.
  let finish;
  const stalled = harness(() => new Promise(resolve => { finish = resolve; }));
  const first = stalled.call('GET', '/api/v1/public/bootstrap', {answer:'public-catalog.json'});
  await flush();
  stalled.expire();
  assert.equal(await outcome(first), 'timeout');
  finish({status:200,text: async () => '{"late":true}'});
  assert.equal(await outcome(first), 'timeout');
  assert.equal(stalled.timers.size, 0);
  assert.equal(stalled.requests.length, 1);
  assert.equal(stalled.requests[0][1].credentials, 'same-origin');
  assert.equal(stalled.requests[0][1].redirect, 'error');

  // Even if a response has headers, a stuck body must settle.
  const body = harness(async () => ({status:200,text: () => new Promise(() => {})}), AbortController);
  const second = body.call('GET', '/api/v1/public/bootstrap');
  await flush();
  body.expire();
  assert.equal(await outcome(second), 'timeout');

  // Already cancelled requests must not start; ordinary cancellation also settles without AbortController.
  const cancelled = new AbortController(); cancelled.abort();
  const prior = harness(() => new Promise(() => {}), AbortController);
  assert.equal(await outcome(prior.call('GET', '/api/v1/public/bootstrap', {signal:cancelled.signal})), 'stopped');
  assert.equal(prior.requests.length, 0);
  assert.equal(prior.timers.size, 0);

  const active = new AbortController();
  const caller = harness(() => new Promise(() => {}));
  const third = caller.call('POST', '/api/v1/owner/example', {body:{sample:true},signal:active.signal});
  await flush(); active.abort();
  assert.equal(await outcome(third), 'stopped');
  assert.equal(caller.requests.length, 1);
  assert.equal(caller.timers.size, 0);
  assert.equal(caller.requests[0][1].headers['X-Life-Raft'], '1');

  const normal = harness(async () => ({status:200,text:async()=> '{"ok":true}'}));
  assert.equal((await normal.call('GET', '/api/test')).ok, true);
  assert.equal(normal.timers.size, 0);
  const malformed = harness(async () => ({status:200,text:async()=> 'broken'}));
  assert.equal(await outcome(malformed.call('GET', '/api/test')), 'invalid');
  assert.equal(malformed.timers.size, 0);
  console.log('Mini browser request recovery: stalled fetch/body, late result, cancellation and normal responses passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
