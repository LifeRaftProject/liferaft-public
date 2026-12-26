/* The tool that puts a content package into one file. All data here is made up. */
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pack, write, main } = require('../tools/make-lrpack');

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const made = [];
after(() => made.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function folder(files = { 'index.json': '{"items":[]}', 'maps/area.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' }, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pack-'));
  made.push(root);
  for (const [name, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), body); }
  const manifest = JSON.stringify({ schema: 'liferaft.content-manifest/1', id: 'example-trail', version: '1.0.0', title: { en: 'Example trail' }, publisher: 'Made-up press', created: '2026-12-24', visibility: 'public', compatibility: { products: ['mini'], min_mini: '0.1.0' }, dependencies: [], index: 'index.json', files: Object.entries(files).map(([name, body]) => ({ path: name, size: Buffer.byteLength(body), sha256: sha(body) })), ...extra });
  fs.writeFileSync(path.join(root, 'manifest.json'), manifest);
  return { root, manifest, files };
}
const quiet = () => {};

test('one file holds the manifest and every file in its order', () => {
  const f = folder();
  const out = path.join(f.root, 'out.lrpack');
  write(f.root, out);
  const data = fs.readFileSync(out);
  assert.equal(data.subarray(0, 8).toString('latin1'), 'LRPACK01');
  assert.equal(data.readUInt32LE(8), Buffer.byteLength(f.manifest));
  assert.equal(data.readUInt32LE(12), 0);
  assert.deepEqual(data, pack(f.manifest, f.files));
  assert.equal(data.length, 16 + Buffer.byteLength(f.manifest) + Object.values(f.files).reduce((sum, body) => sum + Buffer.byteLength(body), 0));
});
test('a signature is carried as it is', () => {
  const f = folder();
  fs.writeFileSync(path.join(f.root, 'manifest.sig'), Buffer.alloc(70, 7));
  const out = path.join(f.root, 'out.lrpack');
  assert.equal(write(f.root, out).signed, true);
  assert.equal(fs.readFileSync(out).readUInt32LE(12), 70);
});
test('a file that changed leaves no half-written package', () => {
  const f = folder();
  fs.writeFileSync(path.join(f.root, 'maps/area.svg'), 'something else');
  const out = path.join(f.root, 'out.lrpack');
  assert.equal(main([f.root, out], quiet), 1);
  assert.equal(fs.existsSync(out), false);
});
test('an existing file is never overwritten', () => {
  const f = folder();
  const out = path.join(f.root, 'out.lrpack');
  fs.writeFileSync(out, 'mine');
  assert.equal(main([f.root, out], quiet), 1);
  assert.equal(fs.readFileSync(out, 'utf8'), 'mine');
});
test('names that a memory card would mix up, and broken manifests, are refused', () => {
  for (const f of [folder({ 'index.json': '{}', 'INDEX.json': 'b' }), folder(undefined, { id: 'Bad Id' })]) {
    const out = path.join(f.root, 'out.lrpack');
    assert.equal(main([f.root, out], quiet), 1);
    assert.equal(fs.existsSync(out), false);
  }
  assert.equal(main([], quiet), 2);
});
