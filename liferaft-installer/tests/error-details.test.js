'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { explain } = require('../lib/tools');

test('error details keep the last twelve meaningful lines after filtering progress', () => {
  const lines = Array.from({ length: 14 }, (_, i) => 'Example line ' + (i + 1));
  const output = lines.concat('  Writing at example', 'Reading from example', '  ', 'Final message').join('\r\n');
  assert.equal(explain(output).details, lines.slice(-11).concat('Final message').join('\n'));
});
