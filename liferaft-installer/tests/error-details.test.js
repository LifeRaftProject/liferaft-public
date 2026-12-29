'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { explain } = require('../lib/tools');

test('error details keep the last twelve meaningful lines after filtering progress', () => {
  const lines = Array.from({ length: 14 }, (_, i) => 'Example line ' + (i + 1));
  const output = lines.concat('  Writing at example', 'Reading from example', '  ', 'Final message').join('\r\n');
  assert.equal(explain(output).details, lines.slice(-11).concat('Final message').join('\n'));
});

test('port access errors do not assume another program is responsible', () => {
  for (const text of ['PermissionError', 'Access is denied', 'port is busy']) {
    const problem = explain(text);
    assert.equal(problem.kind, 'busy');
    assert.equal(problem.message, 'The installer could not access this USB port.');
  }
  assert.notEqual(explain('Access is denied: device is not functioning').kind, 'busy');
});

test('connection help changes after the board answers', () => {
  const failure = 'Failed to connect: No serial data received.';
  const before = explain(failure);
  assert.equal(before.kind, 'silent');
  assert.match(before.help, /BOOT/);
  for (const marker of ['Chip type: ExampleChip', 'Stub flasher running']) {
    const after = explain(marker + '\n' + failure);
    assert.equal(after.kind, 'lost');
    assert.doesNotMatch(after.help, /BOOT/);
  }
});
