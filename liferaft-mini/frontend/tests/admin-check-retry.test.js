'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function screen(incoming) {
  const nodes = {}, requests = [], timers = new Map();
  const ui = vm.createContext({
    PANELS: {}, cardScan: null, sending: null, scanContentCard() {}, document: { addEventListener() {} }, t: key => key, explain: problem => problem.kind,
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    el(tag, attrs, children) {
      const node = { ...attrs, children, querySelector: () => null };
      if (attrs.id) nodes[attrs.id] = node;
      return node;
    },
    byId: id => nodes[id], add(node, child) { node.children = child; }, clear(node) { node.children = []; return node; },
    card() {}, facts() {}, formatDay() {}, showCardScanNotice() {}, incomingParts() {},
    say(node, text, kind) { node.text = text; node.hidden = !text; node.kind = kind; },
    call(method, url) {
      requests.push([method, url]);
      return requests.length === 1 ? Promise.reject({ kind: 'offline' }) : Promise.resolve({ content: { incoming: null, packages: [{ state: 'private' }] } });
    }
  });
  for (const file of ['admin-main.js', 'admin-content.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  ui.owner.tab = 'content';
  ui.owner.token = 'fictional';
  ui.stopSending = ui.showSignIn = () => {};
  ui.owner.state = { content: { incoming: incoming ? { state: 'checking' } : null, packages: incoming ? [] : [{ state: 'checking' }] } };
  ui.storageSummary = ui.packageRows = ui.fillPackages = ui.fillIncoming = () => [];
  ui.PANELS.content();
  ui.watchChecks();
  const poll = [...timers.keys()].find(fn => timers.get(fn) === 1500);
  timers.delete(poll);
  poll();
  return { ui, nodes, requests, timers };
}

for (const incoming of [true, false]) {
  test('Owner can retry interrupted ' + (incoming ? 'upload' : 'publication') + ' checks without writing', async () => {
    const { ui, nodes, requests, timers } = screen(incoming);
    await new Promise(resolve => setImmediate(resolve));
    const notice = nodes['check-message'];
    assert.equal(notice?.text, 'offline');
    assert.equal(notice.kind, 'bad');
    assert.equal([...timers.values()].includes(1500), false);
    const retry = nodes['check-retry'];
    assert.equal(retry.hidden, false);
    retry.on.click();
    assert.equal(retry.disabled, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ui.owner.state.content.packages[0].state, 'private');
    assert.equal(notice.hidden, true);
    assert.equal(retry.hidden, true);
    assert.deepEqual(requests, [['GET', '/api/v1/admin/state'], ['GET', '/api/v1/admin/state']]);
    assert.equal([...timers.values()].includes(1500), false);
  });
}

test('Reopening Content keeps the retry until the Mini answers', async () => {
  const { ui, nodes } = screen(true);
  await new Promise(resolve => setImmediate(resolve));
  ui.PANELS.content();
  assert.equal(nodes['check-message'].text, 'offline');
  assert.equal(nodes['check-retry'].hidden, false);
});

test('An older failed poll cannot replace a newer confirmed state', async () => {
  const { ui, nodes } = screen(false);
  ui.owner.state = { content: { incoming: null, packages: [] } };
  ui.watchChecks();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes['check-message'].hidden, true);
  assert.equal(nodes['check-retry'].hidden, true);
});

const settle = () => new Promise(resolve => setImmediate(resolve));
const state = status => ({ content: { incoming: null, packages: [{ state: status }] } });

async function pendingRetry() {
  const screenState = screen(false);
  const { ui, nodes, requests } = screenState;
  await settle();
  const pending = {};
  pending.promise = new Promise((resolve, reject) => { pending.resolve = resolve; pending.reject = reject; });
  ui.call = (method, url) => {
    requests.push([method, url]);
    return pending.promise;
  };
  nodes['check-retry'].on.click();
  return { ...screenState, pending };
}

test('Reopening during retry retains one in-flight read and updates the current panel', async () => {
  const { ui, nodes, requests, pending } = await pendingRetry();
  ui.PANELS.content();
  assert.equal(nodes['check-retry'].disabled, true);
  nodes['check-retry'].on.click();
  assert.deepEqual(requests, Array(2).fill(['GET', '/api/v1/admin/state']));
  pending.resolve(state('private'));
  await settle();
  assert.equal(nodes['check-retry'].hidden, true);
  assert.equal(ui.owner.state.content.packages[0].state, 'private');
});

for (const status of ['private', 'checking']) {
  test('A late success cannot overwrite a newer ' + status + ' state or replace its timer', async () => {
    const { ui, timers, pending } = await pendingRetry();
    const newer = state(status);
    ui.owner.state = newer;
    ui.watchChecks();
    const scheduled = [...timers.keys()];
    pending.resolve(state('public'));
    await settle();
    assert.equal(ui.owner.state, newer);
    assert.deepEqual([...timers.keys()], scheduled);
  });
}

test('A late success cannot restore signed-out state', async () => {
  const { ui, pending, timers } = await pendingRetry();
  ui.signedOut('ended');
  pending.resolve(state('checking'));
  await settle();
  assert.equal(ui.owner.state, null);
  assert.equal([...timers.values()].includes(1500), false);
});

for (const expired of [false, true]) {
  test('An old ' + (expired ? 'session error' : 'success') + ' cannot affect a new login', async () => {
    const { ui, pending, nodes } = await pendingRetry();
    ui.signedOut('ended');
    const newer = state('private');
    ui.call = async () => newer;
    nodes['sign-out'] = {};
    ui.showTab = ui.readTab = () => {};
    ui.signedIn({ token: 'new-fictional', idle_seconds: 900 });
    await settle();
    if (expired) pending.reject({ code: 'not_signed_in' });
    else pending.resolve(state('public'));
    await settle();
    assert.equal(ui.owner.token, 'new-fictional');
    assert.equal(ui.owner.state, newer);
  });
}

test('A current expired session still returns to sign-in', async () => {
  const { ui, pending } = await pendingRetry();
  pending.reject({ code: 'not_signed_in' });
  await settle();
  assert.equal(ui.owner.state, null);
  assert.equal(ui.owner.token, null);
});

test('A changed owner state alone invalidates a late read', async () => {
  const { ui, pending } = await pendingRetry();
  const newer = state('private');
  ui.owner.state = newer;
  pending.resolve(state('public'));
  await settle();
  assert.equal(ui.owner.state, newer);
});

test('A changed token alone invalidates a late session error', async () => {
  const { ui, pending } = await pendingRetry();
  ui.owner.token = 'replacement-fictional';
  pending.reject({ code: 'not_signed_in' });
  await settle();
  assert.equal(ui.owner.token, 'replacement-fictional');
});

test('Rescheduling for the same object invalidates the previous generation', async () => {
  const { ui, pending, timers } = await pendingRetry();
  const same = ui.owner.state;
  ui.watchChecks();
  const scheduled = [...timers.keys()];
  pending.resolve(state('public'));
  await settle();
  assert.equal(ui.owner.state, same);
  assert.deepEqual([...timers.keys()], scheduled);
});
