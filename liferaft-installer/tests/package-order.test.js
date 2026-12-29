'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compareVersions } = require('../lib/firmware');

test('package ordering compares numeric core versions before prerelease labels', () => {
  assert(compareVersions('0.1.10', '0.1.2') > 0);
  assert(compareVersions('0.2.0', '0.1.10') > 0);
  assert(compareVersions('1.0.0-alpha.1', '0.9.9') > 0);
  assert(compareVersions('0.1.0-alpha.1', '0.1.0') < 0);
  assert(compareVersions('0.1.0-alpha.10', '0.1.0-alpha.2') > 0);
  assert(compareVersions('0.1.0-alpha.2', '0.1.0-alpha.10') < 0);
  assert.equal(compareVersions('0.1.0-alpha.2', '0.1.0-alpha.2'), 0);
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0);
});
