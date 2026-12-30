'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inventory, stageSmokeCopy } = require('../tools/verify-installer-zip');

test('failed smoke staging removes only its own temporary copy', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke fixture '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const source = path.join(base, 'source');
  const temp = path.join(base, 'temp');
  const file = path.join(source, 'sample.txt');
  fs.mkdirSync(source);
  fs.mkdirSync(temp);
  fs.writeFileSync(file, 'one');
  const expected = inventory(source);
  const prior = stageSmokeCopy(source, expected, temp);
  const priorFile = path.join(prior.copy, 'sample.txt');
  assert.equal(fs.readFileSync(priorFile, 'utf8'), 'one');

  fs.writeFileSync(file, 'two');
  assert.throws(() => stageSmokeCopy(source, expected, temp), /smoke copy differs/);
  assert.deepEqual(fs.readdirSync(temp), [path.basename(prior.work)]);
  assert.equal(fs.readFileSync(file, 'utf8'), 'two');

  assert.throws(() => stageSmokeCopy(path.join(base, 'missing'), expected, temp), { code: 'ENOENT' });
  assert.deepEqual(fs.readdirSync(temp), [path.basename(prior.work)]);
  assert.equal(fs.readFileSync(priorFile, 'utf8'), 'one');
});
