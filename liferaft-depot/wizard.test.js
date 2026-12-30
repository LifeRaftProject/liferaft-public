const { test } = require('node:test');
const assert = require('node:assert/strict');
const { wizard } = require('./wizard');

test('summarizes selected rows and keeps failed distinct from last good', () => {
  const result = wizard([
    { id: 'a', step: 'apps', bytes: 8, status: 'failed', lastGood: true },
    { id: 'b', step: 'maps', bytes: null, status: 'planned', lastGood: false }
  ], 20);
  assert.deepEqual(result.steps, { apps: 1, maps: 1, content: 0 });
  assert.equal(result.knownLowerBound, 8);
  assert.equal(result.unknownCount, 1);
  assert.equal(result.room, null);
  assert.equal(result.rows[0].failed, true);
  assert.equal(result.rows[0].lastGood, true);
  assert.equal(result.actions.download, 'manual only');
});

test('reports room and shortfall when sizes are known', () => {
  assert.equal(wizard([
    { id: 'x', step: 'content', bytes: 12, status: 'ready', lastGood: true }
  ], 10).shortfall, 2);
});

test('rejects duplicates and unsafe totals', () => {
  const row = { id: 'x', step: 'apps', bytes: 1, status: 'ready', lastGood: false };
  assert.throws(() => wizard([row, row], 10), TypeError);
  assert.throws(() => wizard([
    { ...row, bytes: Number.MAX_SAFE_INTEGER },
    { ...row, id: 'y', bytes: 1 }
  ], 10), RangeError);
});

test('unknown amounts cannot hide an already exceeded budget', () => {
  const row = { id: 'a', step: 'content', status: 'planned', lastGood: false, bytes: 5 };
  const r = wizard([row, {...row,id:'b',bytes:null}],4);
  assert.equal(r.overBudget,true);
  assert.equal(r.shortfall,null);
  assert.equal(wizard([row],5).room,0);
});

test('exact fit stays uncertain until the last size is known', () => {
  const known = { id: 'a', step: 'apps', bytes: 10, status: 'ready', lastGood: true };
  const pending = { id: 'b', step: 'maps', bytes: null, status: 'planned', lastGood: false };
  const estimate = wizard([known, pending], 10);
  assert.equal(estimate.overBudget, false);
  assert.equal(estimate.room, null);
  assert.equal(estimate.shortfall, null);

  const resolved = wizard([known, { ...pending, bytes: 3 }], 10);
  assert.equal(resolved.overBudget, true);
  assert.equal(resolved.room, 0);
  assert.equal(resolved.shortfall, 3);
});
