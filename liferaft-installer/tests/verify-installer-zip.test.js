'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inventory, checkCopy, checkZip, packVerified } = require('../tools/verify-installer-zip');

test('packaged bytes match the pre-launch copy including the manifest', { skip: process.platform !== 'win32' }, t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'installer check '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const name = 'Example (test version)';
  const root = path.join(base, name);
  const copy = path.join(base, 'copy');
  const file = path.join(root, 'nested', 'example text.txt');
  const sums = path.join(root, 'SHA256SUMS.txt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'abc');
  fs.writeFileSync(sums, 'fictional manifest');
  const expected = inventory(root);
  fs.cpSync(root, copy, { recursive: true });
  checkCopy(copy, expected);
  fs.writeFileSync(path.join(copy, 'SHA256SUMS.txt'), 'other');
  assert.throws(() => checkCopy(copy, expected), /smoke copy differs/);

  const zip = path.join(base, name + '.zip');
  const pack = () => packVerified(base, name, expected);
  assert.equal(pack(), zip);
  assert.ok(fs.statSync(zip).size > 0);
  fs.unlinkSync(zip);
  function reject(reason) {
    assert.throws(pack, reason);
    assert.equal(fs.existsSync(zip), false);
  }
  fs.writeFileSync(file, 'xyz');
  reject(/ZIP content differs/);
  fs.writeFileSync(file, 'abc');
  fs.writeFileSync(sums, 'different manifest');
  reject(/ZIP content differs/);
  fs.writeFileSync(sums, 'fictional manifest');
  fs.writeFileSync(path.join(root, 'extra.txt'), '');
  reject(/Unexpected or duplicate/);
  fs.unlinkSync(path.join(root, 'extra.txt'));
  fs.unlinkSync(sums);
  reject(/Missing ZIP file/);
});

test('verified repeat cannot replace an earlier ZIP, even when verification fails', { skip: process.platform !== 'win32' }, t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'installer repeat '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const name = 'Fixture';
  const root = path.join(base, name);
  fs.mkdirSync(root);
  const file = path.join(root, 'sample.txt');
  fs.writeFileSync(file, 'one');
  const first = inventory(root);
  const zip = packVerified(base, name, first);
  const before = fs.readFileSync(zip);
  fs.writeFileSync(file, 'two');
  assert.throws(() => packVerified(base, name, first), /ZIP content differs/);
  assert.deepEqual(fs.readFileSync(zip), before);
  assert.throws(() => packVerified(base, name, inventory(root)), { code: 'EEXIST' });
  assert.deepEqual(fs.readFileSync(zip), before);
  assert.deepEqual(fs.readdirSync(base).sort(), [name, name + '.zip']);
});

test('case aliases, file versus directory conflicts and duplicate directories fail closed', { skip: process.platform !== 'win32' }, t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'installer paths '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const name = 'Fixture';
  const root = path.join(base, name);
  fs.mkdirSync(path.join(root, 'App'), { recursive: true });
  fs.writeFileSync(path.join(root, 'App', 'a.txt'), 'text');
  const expected = inventory(root);
  const zip = packVerified(base, name, expected);
  const digest = expected.get('App/a.txt');
  for (const alias of ['app/b.txt', 'APP', 'App/A.TXT', 'App/../a.txt', 'App./b.txt']) {
    assert.throws(() => checkZip(zip, name, new Map([...expected, [alias, digest]])), /Ambiguous installer path/);
  }
  const twice = path.join(base, 'duplicates.zip');
  require('node:child_process').execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'),
    ['-a', '-cf', twice, '-C', base, name, name], { windowsHide: true });
  assert.throws(() => checkZip(twice, name, expected), /Unexpected or duplicate ZIP directory/);
});

test('a competing file arriving at publication wins without modification', { skip: process.platform !== 'win32' }, t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'installer race '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'Fixture');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'sample.txt'), 'fictional');
  const zip = root + '.zip';
  // Insert a competing result immediately before the real filesystem operation.
  for (const op of ['linkSync', 'renameSync']) {
    const publish = fs[op];
    t.mock.method(fs, op, (from, to) => {
      if (to === zip) fs.writeFileSync(zip, 'other build', { flag: 'wx' });
      return publish(from, to);
    });
  }
  assert.throws(() => packVerified(base, 'Fixture', inventory(root)), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(zip, 'utf8'), 'other build');
});
