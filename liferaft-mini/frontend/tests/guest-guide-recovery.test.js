'use strict';
/* Guest recovery logic in V8 with the real client, schemas and local HTTP
   pretend Mini. This does not simulate, or qualify, physical Wi-Fi or sleep. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { build } = require('../tools/build'), { start } = require('../tools/test-device');
const LRSchema = require('../../../liferaft-shared/js/schema'), { readAll } = require('../../../liferaft-shared/js/load-schemas');
const source = name => fs.readFileSync(path.join(__dirname, '../src/js', name), 'utf8');
let folder, device, guidePaths;
test.before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-guest-guide-recovery-'));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '../../VERSION'), 'utf8').trim() });
  device = await start(folder, { packages: [] });
  guidePaths = Object.fromEntries(['en','es'].map(id => {
    const file = device.table.files.find(f => f.path.startsWith(`guides-${id}.`) && f.path.endsWith('.json'));
    assert.ok(file, `real built guide ${id}`); return [id, file.served_at[0]];
  }));
});
test.after(() => { if (device) device.stop(); if (folder) fs.rmSync(folder, { recursive: true, force: true }); });

function harness(t, id = 'en') {
  let gate = null;
  const requests = [], modes = [], changes = [], timers = new Set(), saved = new Map();
  const context = vm.createContext({
    LRSchema, SCHEMAS: readAll(), CONFIG: { guides: guidePaths }, language: id,
    window: { AbortController }, AbortController, document: { hidden: false },
    keep: { get: key => saved.get(key), set: (key, value) => saved.set(key, value), remove: key => saved.delete(key) },
    setTimeout: (fn, ms) => { const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms); timer.unref(); timers.add(timer); return timer; },
    clearTimeout: timer => { clearTimeout(timer); timers.delete(timer); },
    fetch: async (uri, options) => {
      const url = new URL(uri, device.guest);
      assert.equal(url.origin, device.guest, 'only synthetic local Mini');
      assert.equal(options.credentials, 'same-origin'); assert.equal(options.redirect, 'error');
      requests.push(url.pathname);
      if (Object.values(guidePaths).includes(url.pathname)) modes.push(options.cache);
      if (gate && url.pathname === gate.path) await gate.promise;
      return fetch(url, options);
    }
  });
  vm.runInContext(source('client.js'), context);
  vm.runInContext(source('guest-data.js'), context);
  context.changeListeners.push(value => changes.push(value));
  t.after(() => { if (gate) gate.release(); for (const timer of timers) clearTimeout(timer); device.control.fault = null; });
  const count = lang => requests.filter(request => request === guidePaths[lang]).length;
  const hold = lang => { let release; const promise = new Promise(resolve => { release = resolve; }); gate = { path: guidePaths[lang], promise, release }; return () => { release(); gate = null; }; };
  return { context, count, changes, hold, modes };
}
const deny = r => ({ status: 503, body: '{}' });
const guideFault = r => Object.values(guidePaths).includes(r.path) ? deny(r) : null;
async function failInitial(h, id) {
  device.control.fault = guideFault;
  assert.equal(await h.context.loadGuides(id), null);
  // The initial guest startup prefetch retries once before the network returns.
  assert.equal(await h.context.loadGuides(id), null);
  assert.equal(h.context.guideRequests[id], null);
  assert.ok(h.context.known.guidesProblem);
}
async function guideReady(h, id) {
  await h.context.guideRequests[id];
  assert.ok(h.context.known.guides[id], 'successful reconnect automatically restores selected built-in guides');
  assert.equal(h.context.known.guides[id].language, id);
  assert.ok(h.context.known.guides[id].guides.length > 6);
  assert.equal(h.context.known.guidesProblem, null);
  assert.ok(h.changes.includes('guides'));
}

test('guest reconnect after initial guide failure automatically restores selected guides', async t => {
  const h = harness(t, 'es');
  await failInitial(h, 'es');
  assert.equal(h.count('es'), 2);
  assert.equal(h.count('en'), 0);
  // An unsuccessful bootstrap cannot justify another guide fetch.
  device.control.fault = deny;
  await h.context.refresh();
  assert.equal(h.context.known.state, 'none');
  assert.equal(h.count('es'), 2);
  device.control.fault = null;
  await h.context.refresh();
  assert.equal(h.context.known.state, 'live');
  await guideReady(h, 'es');
  assert.equal(h.count('es'), 3);
  assert.equal(h.count('en'), 0, 'do not prefetch unrelated languages on recovery');
  await h.context.refresh();
  assert.equal(h.count('es'), 3, 'loaded guides are not fetched again');
});

test('guest reopening after hidden refresh recovers guides only when visible', async t => {
  const h = harness(t);
  await failInitial(h, 'en');
  device.control.fault = null;
  h.context.document.hidden = true;
  await h.context.refresh();
  assert.equal(h.context.known.state, 'live');
  assert.equal(h.count('en'), 2, 'hidden page does not retry');
  h.context.document.hidden = false;
  await h.context.refresh();
  await guideReady(h, 'en');
  assert.equal(h.count('en'), 3);
});

test('a working or in-flight guide request is preserved on catalog refresh', async t => {
  const h = harness(t);
  device.control.fault = null;
  const release = h.hold('en');
  const pending = h.context.loadGuides('en');
  await h.context.refresh();
  assert.equal(h.context.guideRequests.en, pending);
  assert.equal(h.count('en'), 1);
  release();
  await pending;
  await guideReady(h, 'en');
  await h.context.refresh();
  assert.equal(h.count('en'), 1);
});

test('a failed recovery stays retryable but never loops within one catalog refresh', async t => {
  const h = harness(t);
  await failInitial(h, 'en');
  await h.context.refresh();
  await h.context.guideRequests.en;
  assert.equal(h.count('en'), 3, 'exactly one recovery attempt per successful bootstrap');
  assert.equal(h.context.guideRequests.en, null);
  assert.ok(h.context.known.guidesProblem);
  device.control.fault = null;
  await h.context.refresh();
  await guideReady(h, 'en');
  assert.equal(h.count('en'), 4);
});

/* Delay only delivery of actual client results to guest-data. The underlying
   HTTP, schema checks and success/failure remain those of the pretend Mini. */
function holdGuideResults(t, h, id) {
  const originalCall = h.context.call, held = [];
  h.context.call = (method, uri, options) => {
    const actual = originalCall(method, uri, options);
    if (uri !== guidePaths[id]) return actual;
    const result = actual.then(value => ({ value }), error => ({ error }));
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    held.push({ result, release });
    return Promise.all([result, gate]).then(([outcome]) => {
      if (Object.hasOwn(outcome, 'error')) throw outcome.error;
      return outcome.value;
    });
  };
  t.after(() => held.forEach(entry => entry.release()));
  return held;
}

test('stale guide failure cannot clear a newer manual retry or start a third fetch on reconnect', async t => {
  const h = harness(t, 'es'), held = holdGuideResults(t, h, 'es');
  device.control.fault = guideFault;
  const older = h.context.loadGuides('es');
  assert.ok((await held[0].result).error, 'actual old HTTP request failed');
  device.control.fault = null;
  h.context.retryGuides();
  const newer = h.context.guideRequests.es;
  assert.notEqual(newer, older);
  assert.ok((await held[1].result).value, 'actual retry received a valid guide');
  const before = h.changes.filter(value => value === 'guides').length;
  held[0].release();
  assert.equal(await older, null);
  await h.context.refresh();
  assert.equal(h.count('es'), 2, 'no third request while newer manual retry is pending');
  assert.equal(h.context.guideRequests.es, newer, 'older failure must not clear newer slot');
  assert.equal(h.context.known.guidesProblem, null, 'older failure must not re-show an error');
  assert.equal(h.changes.filter(value => value === 'guides').length, before, 'older failure must not notify readers');
  held[1].release();
  await guideReady(h, 'es');
});

test('stale guide success cannot replace the latest successful manual retry or notify readers', async t => {
  const h = harness(t), held = holdGuideResults(t, h, 'en');
  device.control.fault = null;
  const older = h.context.loadGuides('en');
  const oldDocument = (await held[0].result).value;
  assert.ok(oldDocument);
  h.context.retryGuides();
  const newer = h.context.guideRequests.en;
  const newDocument = (await held[1].result).value;
  assert.ok(newDocument);
  assert.notEqual(oldDocument, newDocument, 'two actual schema-validated HTTP responses');
  held[1].release();
  assert.equal(await newer, newDocument);
  assert.equal(h.context.known.guides.en, newDocument);
  const before = h.changes.filter(value => value === 'guides').length;
  held[0].release();
  assert.ok((await older) === null, 'stale success returns no guide');
  assert.equal(h.context.known.guides.en, newDocument, 'latest published guide remains');
  assert.equal(h.context.guideRequests.en, newer);
  assert.equal(h.context.known.guidesProblem, null);
  assert.equal(h.changes.filter(value => value === 'guides').length, before, 'stale success must not notify readers');
  assert.equal(h.count('en'), 2);
});

for (const body of ['{', '{}']) {
  test('retry refreshes only the malformed guide after a 200 response: ' + body, async t => {
    const h = harness(t);
    device.control.fault = r => r.path === guidePaths.en ? { status: 200, body } : null;
    assert.equal(await h.context.loadGuides('en'), null);
    assert.equal(h.context.known.guidesProblem.kind, 'invalid');
    await h.context.loadGuides('es');
    device.control.fault = r => r.path === guidePaths.en ? 'drop' : null;
    h.context.retryGuides();
    assert.equal(await h.context.guideRequests.en, null);
    device.control.fault = null;
    await h.context.refresh();
    await guideReady(h, 'en');
    assert.deepEqual(h.modes, ['default', 'default', 'reload', 'reload']);
    await h.context.refresh();
    assert.equal(h.count('en'), 3);
  });
}

test('a failed HTTP status leaves normal offline guide caching intact', async t => {
  const h = harness(t);
  await failInitial(h, 'en');
  device.control.fault = null;
  h.context.retryGuides();
  await guideReady(h, 'en');
  assert.deepEqual(h.modes, ['default', 'default', 'default']);
});
