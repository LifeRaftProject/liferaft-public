#!/usr/bin/env node
/* Life Raft: checks the shared schemas, their examples and the checker itself.
     node liferaft-shared/tests/test-schemas.js                                  */
'use strict';
const assert = require('assert');
const { create } = require('../js/schema.js');
const { readAll, closure, compact } = require('../js/load-schemas.js');
const examples = require('../fixtures/examples.js');

let passed = 0;
const failures = [];
function test(name, body) {
  try { body(); passed++; } catch (error) { failures.push(`${name}: ${error.message.split('\n')[0]}`); }
}
const clean = (value) => JSON.parse(JSON.stringify(value));

const all = readAll();
const checker = create(all);
const small = create(compact(all));

test('every schema file has examples, except the shared parts', () => {
  const missing = Object.keys(all).filter((name) => name !== 'common.json' && !Object.keys(examples).some((key) => key.split('#')[0] === name));
  assert.deepStrictEqual(missing, []);
});
test('every example set has a schema', () => {
  assert.deepStrictEqual(Object.keys(examples).filter((name) => !all[name.split('#')[0]]), []);
});
for (const [name, schema] of Object.entries(all)) {
  test(`${name} says what it is`, () => {
    assert.strictEqual(schema.$id, `liferaft:${name.replace('.json', '')}/1`);
    assert.ok(schema.title && schema.title.length > 5);
  });
}

for (const [name, set] of Object.entries(examples)) {
  set.good.forEach((example, i) => {
    test(`${name} accepts good example ${i + 1}`, () => assert.deepStrictEqual(checker.validate(name, clean(example)), []));
    test(`${name} without comments accepts good example ${i + 1}`, () => assert.deepStrictEqual(small.validate(name, clean(example)), []));
  });
  for (const [what, change, rule] of set.broken) {
    test(`${name} refuses: ${what}`, () => {
      const example = clean(set.good[0]);
      change(example);
      const errors = checker.validate(name, clean(example));
      assert.ok(errors.length > 0, 'was accepted');
      assert.ok(errors.some((error) => error.rule.startsWith(rule)), `expected rule "${rule}", got ${JSON.stringify(errors)}`);
      assert.ok(small.validate(name, clean(example)).length > 0, 'was accepted without comments');
    });
  }
  test(`${name} refuses null, text, number and list`, () => {
    for (const wrong of [null, 'text', 5, []]) assert.ok(checker.validate(name, wrong).length > 0, `accepted ${JSON.stringify(wrong)}`);
  });
}

test('checker refuses a schema with an unknown rule', () => {
  assert.throws(() => create({ 'x.json': { type: 'object', minProperties: 1 } }), /Unknown schema keyword/);
});
test('checker refuses an unknown rule deep inside', () => {
  assert.throws(() => create({ 'x.json': { properties: { a: { items: { format: 'email' } } } } }), /Unknown schema keyword/);
});
test('checker refuses a reference to nowhere', () => {
  assert.throws(() => create({ 'x.json': { $ref: 'y.json' } }), /Unknown schema file/);
  assert.throws(() => create({ 'x.json': { $ref: '#/$defs/nothing' } }), /Unknown target/);
});
test('checker stops at endless nesting', () => {
  const loop = create({ 'x.json': { type: 'object', properties: { a: { $ref: 'x.json' } } } });
  let deep = {};
  for (let i = 0; i < 100; i++) deep = { a: deep };
  assert.ok(loop.validate('x.json', deep).length > 0);
});
test('checker counts characters, not halves', () => {
  const two = create({ 'x.json': { type: 'string', maxLength: 2 } });
  assert.deepStrictEqual(two.validate('x.json', '🛟🛟'), []);
  assert.strictEqual(two.validate('x.json', '🛟🛟🛟').length, 1);
});
test('checker is not fooled by inherited names', () => {
  const one = create({ 'x.json': { type: 'object', required: ['constructor'] } });
  assert.strictEqual(one.validate('x.json', {}).length, 1);
});
test('a page gets only the schemas it needs', () => {
  assert.deepStrictEqual(closure(all, ['public-catalog.json']), ['announcement.json', 'common.json', 'public-catalog.json']);
});
/* All field names that a schema can hold, with everything it refers to. */
function fieldNames(names) {
  const found = new Set();
  const visit = (node) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== 'object') return;
    if (node.properties) Object.keys(node.properties).forEach((key) => found.add(key));
    Object.values(node).forEach(visit);
  };
  closure(all, names).forEach((name) => visit(all[name]));
  return found;
}
test('formats that are shown or stored widely have no secret fields', () => {
  for (const name of ['admin-state.json', 'public-catalog.json', 'event-log.json', 'selftest.json', 'setup-status.json', 'deployment.json', 'device-status.json', 'device.json', 'diagnostic-report.json']) {
    for (const field of ['passphrase', 'recovery_code', 'token', 'key', 'secret']) assert.ok(!fieldNames([name]).has(field), `${name} has "${field}"`);
  }
  // The setup page needs a suggested guest password. The others never hold one.
  for (const name of ['admin-state.json', 'public-catalog.json', 'event-log.json', 'selftest.json', 'deployment.json', 'device-status.json', 'device.json', 'diagnostic-report.json']) {
    assert.ok(!fieldNames([name]).has('password'), `${name} has "password"`);
  }
});

if (failures.length) {
  console.error(`Shared schemas: ${passed} passed, ${failures.length} FAILED`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`Shared schemas: ${passed} passed, 0 failed (${Object.keys(all).length} schemas)`);
