'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const settle = () => new Promise(resolve => setImmediate(resolve));

function panel() {
  const document = { addEventListener() {} }, calls = [], replies = [];
  const ui = vm.createContext({ document, window: {}, clearTimeout() {}, setTimeout() {} });
  for (const file of ['owner-shared', 'admin-views', 'admin-upload', 'admin-content', 'admin-main']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file + '.js'), 'utf8'), ui);
  }
  const walk = node => node ? [node, ...node.children.flatMap(walk)] : [];
  const el = (tag, attrs, children) => ({
    tag, ...attrs, children: [].concat(children || []),
    get firstChild() { return this.children[0]; },
    getAttribute(key) { return this[key] ?? null; },
    querySelectorAll(selector) {
      const [, key] = selector.match(/^\[([\w-]+)\]$/);
      return walk(this).filter(n => n[key] !== undefined);
    },
    setAttribute(key, value) { this[key] = value; },
    focus() { document.activeElement = this; },
    get isConnected() { return walk(list).includes(this); },
    querySelector(selector) {
      const [, key, value] = selector.match(/^\[([\w-]+)="([^"]+)"\]$/);
      return walk(this).find(n => n[key] === value);
    }
  });
  const list = el('div'), title = el('h1'), storage = el('div');
  const nodes = { 'package-list': list, 'tab-title': title, 'storage-summary': storage };
  const copy = { id: 'sample', title: { en: 'Sample' }, version: '1.0.0', files: 1, checked_files: 0,
    size_bytes: 120, manifest_sha256: 'a'.repeat(64), signature: 'valid' };
  const state = status => ({ content: { packages: status ? [{ ...copy, state: status }] : [] },
    status: { storage: { state: 'ok', total_bytes: null } } });
  Object.assign(ui, {
    el, byId: id => nodes[id], clear(node) { node.children = []; return node; },
    add(node, parts) { node.children = [].concat(parts); },
    pick: value => value.en, pickLanguage: () => 'en', formatBytes: String, formatNumber: String,
    t: key => key, packageDetails: () => [], readLists() {}, explain: () => 'fixture',
    showSignIn() { ui.clear(list); },
    call(method, url, options) {
      calls.push([method, url, options.body]);
      return new Promise((resolve, reject) => replies.push({ resolve, reject }));
    }
  });
  Object.assign(ui.owner, { state: state('private'), token: 'fixture', tab: 'content' });
  ui.toSend = { manifest: { id: 'draft' } };
  ui.fillPackages();
  const find = key => walk(list).find(n => n[key]);
  const click = node => { node.focus(); node.on.click(); };
  return { ui, list, state, calls, replies, find, click, draft: ui.toSend, title };
}

for (const final of ['public', 'damaged', null]) {
  test('cancel removal after the final status read shows ' + (final || 'absence') + ' and retains the draft', async () => {
    const { ui, list, state, calls, replies, find, click, draft, title } = panel();
    click(find('data-publish'));
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['PUT', '/api/v1/admin/packages/sample',
      { visibility: 'public', manifest_sha256: 'a'.repeat(64) }]]);
    replies.shift().resolve(state('checking'));
    await settle();
    assert.ok(find('data-withdraw'));
    click(find('data-delete'));
    const cancel = list.querySelector('[data-testid="confirm-no"]');
    ui.readCheckState();
    replies.shift().resolve(state(final));
    await settle();
    assert.equal(ui.document.activeElement, cancel);
    click(cancel);
    assert.equal(find('data-package')?.['data-state'], final || undefined);
    assert.equal(ui.document.activeElement, final ? find('data-delete') : title);
    assert.equal(ui.toSend, draft);
    assert.deepEqual(calls.map(c => c[0]), ['PUT', 'GET']);
  });
}

test('session expiry during publication clears the draft and owner state', async () => {
  const { ui, calls, replies, find, click } = panel();
  click(find('data-publish'));
  replies.shift().reject({ code: 'not_signed_in' });
  await settle();
  assert.equal(ui.owner.state, null);
  assert.equal(ui.owner.token, null);
  assert.equal(ui.toSend, null);
  assert.equal(calls.length, 1);
});

test('ordinary Cancel keeps the original launcher without another request', () => {
  const { ui, list, calls, find, click, draft } = panel();
  const launcher = find('data-delete');
  click(launcher);
  click(list.querySelector('[data-testid="confirm-no"]'));
  assert.equal(ui.document.activeElement, launcher);
  assert.equal(find('data-delete'), launcher);
  assert.equal(ui.toSend, draft);
  assert.deepEqual(calls, []);
});

test('withdraw during verification stays explicit and retains the selection', async () => {
  const { ui, state, calls, replies, find, click, draft } = panel();
  click(find('data-publish'));
  replies.shift().resolve(state('checking'));
  await settle();
  click(find('data-withdraw'));
  replies.shift().resolve(state('private'));
  await settle();
  assert.deepEqual(calls.map(c => [c[0], c[2].visibility]), [['PUT', 'public'], ['PUT', 'private']]);
  assert.equal(find('data-package')['data-state'], 'private');
  assert.equal(ui.toSend, draft);
});

test('Cancel never focuses Delete for a replacement with the same ID', async () => {
  const { ui, list, state, replies, find, click, title } = panel();
  click(find('data-delete'));
  const replacement = state('changed');
  replacement.content.packages[0].manifest_sha256 = 'b'.repeat(64);
  ui.readCheckState();
  replies.shift().resolve(replacement);
  await settle();
  click(list.querySelector('[data-testid="confirm-no"]'));
  assert.equal(find('data-package')['data-state'], 'changed');
  assert.equal(ui.document.activeElement, title);
});

for (const [action, status] of [['publish', 'private'], ['withdraw', 'checking'], ['delete', 'private']]) {
  test('a verification poll preserves focus on the same ' + action + ' action only', async () => {
    const { ui, state, calls, replies, find, title, draft } = panel();
    ui.owner.state = state(status);
    ui.fillPackages();
    const key = 'data-' + action;
    const first = find(key);
    first.focus();
    ui.readCheckState();
    replies.shift().resolve(state(status));
    await settle();
    assert.notEqual(first, find(key));
    assert.equal(ui.document.activeElement, find(key));
    const replacement = state(status);
    replacement.content.packages[0].manifest_sha256 = 'b'.repeat(64);
    ui.readCheckState();
    replies.shift().resolve(replacement);
    await settle();
    assert.equal(ui.document.activeElement, title);
    assert.equal(ui.toSend, draft);
    assert.deepEqual(calls.map(c => c[0]), ['GET', 'GET']);
  });
}

test('a completed publish never focuses Withdraw or steals outside focus', async () => {
  for (const outside of [false, true]) {
    const { ui, state, calls, replies, find, click, title } = panel();
    click(find('data-publish'));
    const field = ui.el('input');
    if (outside) field.focus();
    replies.shift().resolve(state('checking'));
    await settle();
    assert.ok(find('data-withdraw'));
    assert.equal(ui.document.activeElement, outside ? field : title);
    assert.deepEqual(calls.map(c => c[0]), ['PUT']);
  }
});
