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

test('short writes are retried until the complete package is written', (t) => {
  const f = folder();
  const out = path.join(f.root, 'out.lrpack');
  const originalWrite = fs.writeSync;
  let calls = 0;
  t.mock.method(fs, 'writeSync', (fd, bytes, offset = 0, length = bytes.length - offset, position = null) => {
    calls += 1;
    // Model a filesystem accepting only a few bytes from each write.
    return originalWrite(fd, bytes, offset, Math.min(length, 7), position);
  });
  write(f.root, out);
  assert.deepEqual(fs.readFileSync(out), pack(f.manifest, f.files));
  assert.ok(calls > 3, 'partial writes should be retried for header and payloads');
});
test('a write that makes no progress fails and removes the incomplete package', (t) => {
  const f = folder();
  const out = path.join(f.root, 'out.lrpack');
  const originalWrite = fs.writeSync;
  let writes = 0;
  t.mock.method(fs, 'writeSync', (fd, bytes, offset = 0, length = bytes.length - offset, position = null) => {
    if (++writes === 1) return originalWrite(fd, bytes, offset, Math.min(length, 7), position);
    return 0;
  });
  assert.throws(() => write(f.root, out), /write made no progress/);
  assert.equal(fs.existsSync(out), false);
});

test('a storage error after a short write leaves no incomplete package', (t) => {
  const f = folder();
  const out = path.join(f.root, 'out.lrpack');
  const originalWrite = fs.writeSync;
  let writes = 0;
  t.mock.method(fs, 'writeSync', (fd, bytes, offset = 0, length = bytes.length - offset, position = null) => {
    if (++writes === 1) return originalWrite(fd, bytes, offset, Math.min(length, 7), position);
    throw Object.assign(new Error('No space left'), { code: 'ENOSPC' });
  });
  assert.throws(() => write(f.root, out), { code: 'ENOSPC' });
  assert.equal(fs.existsSync(out), false);
});

test('linked files and linked directories cannot include data from outside a pack', { skip: process.platform === 'win32' }, () => {
  const outside = folder();
  for (const useDirectory of [false, true]) {
    const f = folder();
    if (useDirectory) {
      fs.rmSync(path.join(f.root, 'maps'), { recursive: true });
      fs.symlinkSync(path.join(outside.root, 'maps'), path.join(f.root, 'maps'), 'dir');
    } else {
      fs.unlinkSync(path.join(f.root, 'maps/area.svg'));
      fs.symlinkSync(path.join(outside.root, 'maps/area.svg'), path.join(f.root, 'maps/area.svg'), 'file');
    }
    const out = path.join(f.root, 'out.lrpack');
    assert.throws(() => write(f.root, out), /regular files in real directories/);
    assert.equal(fs.existsSync(out), false);
  }
});

test('linked manifest and optional signature (even dangling) are refused', { skip: process.platform === 'win32' }, () => {
  for (const [name, dangling] of [['manifest.json', false], ['manifest.sig', false], ['manifest.sig', true]]) {
    const f = folder();
    const outside = folder();
    if (name === 'manifest.json') fs.unlinkSync(path.join(f.root, name));
    if (name === 'manifest.sig' && !dangling) fs.writeFileSync(path.join(outside.root, name), Buffer.alloc(70, 7));
    fs.symlinkSync(path.join(outside.root, name), path.join(f.root, name), 'file');
    const out = path.join(f.root, 'out.lrpack');
    assert.throws(() => write(f.root, out), /regular files in real directories/);
    assert.equal(fs.existsSync(out), false);
  }
});

test('non-regular listed inputs and oversized metadata are refused', () => {
  const f = folder();
  fs.unlinkSync(path.join(f.root, 'maps/area.svg'));
  fs.mkdirSync(path.join(f.root, 'maps/area.svg'));
  const out = path.join(f.root, 'out.lrpack');
  assert.throws(() => write(f.root, out), /regular files in real directories/);
  assert.equal(fs.existsSync(out), false);
  const oversized = folder();
  const second = path.join(oversized.root, 'out.lrpack');
  fs.writeFileSync(path.join(oversized.root, 'manifest.sig'), Buffer.alloc(81));
  assert.throws(() => write(oversized.root, second), /manifest.sig exceeds/);
  fs.unlinkSync(path.join(oversized.root, 'manifest.sig'));
  fs.writeFileSync(path.join(oversized.root, 'manifest.json'), Buffer.alloc(96 * 1024 + 1));
  assert.throws(() => write(oversized.root, second), /manifest.json exceeds/);
  assert.equal(fs.existsSync(second), false);
});
