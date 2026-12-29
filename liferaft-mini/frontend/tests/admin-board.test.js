'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/js/admin-board.js'), 'utf8');

function fixture(pages) {
  const paths = [], errors = [], exports = [];
  const items = { children: [{ id: 'board-loading' }] };
  const loadError = { hidden: true };
  const nodes = { 'board-items': items, 'board-load-error': loadError, 'board-message': {} };
  const context = {
    PANELS: {}, owner: { token: 'synthetic', copyGeneration: 0 },
    Problem: function (kind) { this.kind = kind; },
    send: (method, path, body, schema) => {
      assert.equal(method, 'GET');
      assert.equal(body, undefined);
      assert.equal(schema, 'admin-messages.json');
      paths.push(path);
      assert.ok(pages.length, 'must not fetch more pages than expected');
      return Promise.resolve(pages.shift());
    },
    byId: id => nodes[id] || items.children.find(child => child.id === id) || null,
    clear: node => { node.children.length = 0; return node; },
    explain: problem => problem.kind,
    say: (place, words, kind) => {
      place.textContent = words;
      place.hidden = !words;
      errors.push([words, kind]);
    },
    press: (_place, work) => work,
    saveFile: (...args) => exports.push(args),
    quietly: problem => errors.push(problem.kind)
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { context, paths, errors, exports, items, loadError };
}

const messages = (from, count) => Array.from({ length: count }, (_, i) => ({ id: 'm-' + (from - i) }));
const page = (from, count, older) => ({ messages: messages(from, count), older });
const isInvalid = problem => problem.kind === 'invalid';

test('a full 48-message Admin board uses five read-only pages', async () => {
  const f = fixture([page(48, 10, 39), page(38, 10, 29), page(28, 10, 19), page(18, 10, 9), page(8, 8, null)]);
  assert.deepEqual(Array.from(await f.context.allMessages(), one => one.id), messages(48, 48).map(one => one.id));
  assert.deepEqual(f.paths, ['messages', 'messages-before/39', 'messages-before/29', 'messages-before/19', 'messages-before/9']);
});

test('an empty board remains empty; reading never opens the board', async () => {
  const f = fixture([{ mode: 'off', approve: true, messages: [], older: null }]);
  assert.equal((await f.context.allMessages()).length, 0);
  assert.deepEqual(f.paths, ['messages']);
});

test('a repeated or increasing older cursor stops instead of querying again', async () => {
  for (const cursor of [20, 21]) {
    const f = fixture([page(29, 10, 20), page(19, 10, cursor)]);
    await assert.rejects(f.context.allMessages(), isInvalid);
    assert.equal(f.paths.length, 2);
  }
});

test('duplicate message IDs, even within one page, are refused', async () => {
  for (const pages of [
    [{ messages: [{ id: 'm-1' }, { id: 'm-1' }], older: null }],
    [page(20, 10, 11), { messages: [{ id: 'm-11' }], older: null }]
  ]) {
    const f = fixture(pages);
    await assert.rejects(f.context.allMessages(), isInvalid);
  }
});

test('an impossible sixth page is refused before its request', async () => {
  const f = fixture([page(50, 1, 50), page(40, 1, 40), page(30, 1, 30), page(20, 1, 20), page(10, 1, 10)]);
  await assert.rejects(f.context.allMessages(), isInvalid);
  assert.equal(f.paths.length, 5);
});

test('a sparse page can still advance past unreadable records', async () => {
  const f = fixture([{ messages: [], older: 20 }, page(19, 2, null)]);
  assert.deepEqual(Array.from(await f.context.allMessages(), one => one.id), ['m-19', 'm-18']);
  assert.deepEqual(f.paths, ['messages', 'messages-before/20']);
});

test('an impossible total or out-of-range older cursor is refused', async () => {
  const f = fixture([page(50, 10, 41), page(40, 10, 31), page(30, 10, 21), page(20, 10, 11), page(10, 10, null)]);
  await assert.rejects(f.context.allMessages(), isInvalid);
  for (const cursor of [0, 1000000000, 1.5]) {
    const f = fixture([page(20, 10, cursor)]);
    await assert.rejects(f.context.allMessages(), isInvalid);
    assert.equal(f.paths.length, 1);
  }
});

test('invalid list is reported to the Admin and cannot be exported as complete', async () => {
  const f = fixture([page(20, 10, 11), page(10, 10, 11)]);
  assert.ok(f.context.byId('board-loading'));
  await f.context.loadBoardItems();
  assert.equal(f.context.byId('board-loading'), null);
  assert.equal(f.loadError.hidden, false);
  assert.equal(f.loadError.textContent, 'invalid');
  assert.deepEqual(f.errors, [['invalid', 'bad']]);
  const e = fixture([page(20, 10, 11), page(10, 10, 11)]);
  e.context.exportBoard();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(e.exports, []);
  assert.deepEqual(e.errors, ['invalid']);
});

test('an invalid refresh keeps the previously displayed rows', async () => {
  const f = fixture([page(20, 10, 11), page(10, 10, 11)]);
  const row = { id: 'existing-row' };
  f.items.children = [row];
  await f.context.loadBoardItems();
  assert.deepEqual(f.items.children, [row]);
  assert.equal(f.loadError.hidden, false);
  assert.equal(f.loadError.textContent, 'invalid');
  assert.deepEqual(f.errors, [['invalid', 'bad']]);
});
