'use strict';

// Offline, authenticated owner process only. Never use request data for either root.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { O_NOFOLLOW, O_RDONLY, O_RDWR, O_CREAT, O_EXCL, O_NONBLOCK, O_DIRECTORY } = fs.constants;
const CHUNK = 256 * 1024;
const LIMITS = { name: 120, platform: 64, type: 24, version: 80, description: 512,
  publisher: 160, source: 320, license: 160, rights: 320, architecture: 64 };

function check(ok, reason) {
  if (!ok) throw Error(reason);
}

function labels(input) {
  check(input && Object.getPrototypeOf(input) === Object.prototype &&
    Reflect.ownKeys(input).length === Object.keys(LIMITS).length, 'metadata');
  const out = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    const s = Object.getOwnPropertyDescriptor(input, key)?.value;
    check(typeof s === 'string' && s.length <= max && Buffer.byteLength(s) <= max &&
      s.trim() && s === s.trim() && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s), 'metadata');
    out[key] = s;
  }
  check(['software', 'book', 'media', 'file'].includes(out.type), 'type');
  return out;
}

function directory(dir, privateRoot) {
  check(typeof dir === 'string' && path.isAbsolute(dir) && path.resolve(dir) === dir &&
    dir !== '/' && fs.realpathSync(dir) === dir, 'directory');
  const uid = process.geteuid();
  const owners = new Set([uid, 0, fs.statSync('/').uid]);
  for (let p = dir; p !== '/'; p = path.dirname(p)) {
    const s = fs.lstatSync(p);
    check(s.isDirectory() && owners.has(s.uid), 'directory');
    if (p === dir) {
      check(s.uid === uid && !(s.mode & (privateRoot ? 0o077 : 0o022)), 'directory');
    } else {
      check(!(s.mode & 0o022) || (s.mode & 0o1000), 'directory');
    }
  }
}

function same(a, b) {
  return b.isFile() && b.nlink === 1n && a.dev === b.dev && a.ino === b.ino &&
    a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function syncDir(dir) {
  const fd = fs.openSync(dir, O_DIRECTORY | O_RDONLY | O_NOFOLLOW);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function fresh(file) {
  return fs.openSync(file, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
}

function write(fd, data) {
  for (let offset = 0; offset < data.length;) {
    const n = fs.writeSync(fd, data, offset, data.length - offset);
    check(n > 0, 'stalled-write');
    offset += n;
  }
}

// Bounded positional reads on the opened file, including a one-byte overrun check.
function measure(fd, size, consume) {
  const buf = Buffer.alloc(CHUNK);
  const hash = crypto.createHash('sha256');
  let at = 0;
  while (at < size) {
    const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - at), at);
    check(n > 0, 'short-read');
    const part = buf.subarray(0, n);
    hash.update(part);
    if (consume) consume(part);
    at += n;
  }
  check(fs.readSync(fd, buf, 0, 1, at) === 0, 'long-read');
  return hash.digest('hex');
}

function intake(root, sourceDir, { file, metadata, bytes, expectedSha256 = null,
  maxBytes, reserveBytes, approved } = {}) {
  check(process.platform === 'linux' && approved === true, 'owner-selection');
  directory(root, true);
  directory(sourceDir, false);
  check(!root.startsWith(sourceDir + '/') && !sourceDir.startsWith(root + '/') &&
    root !== sourceDir, 'overlap');
  check(typeof file === 'string' && file.length <= 200 && Buffer.byteLength(file) <= 200 &&
    file.trim() === file && file && !file.startsWith('.') &&
    !/[\\/:\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(file), 'filename');
  const declared = labels(metadata);
  check([bytes, maxBytes, reserveBytes].every(Number.isSafeInteger) &&
    bytes > 0 && bytes <= maxBytes && reserveBytes >= 0, 'budget');
  check(expectedSha256 === null || (typeof expectedSha256 === 'string' &&
    /^[0-9a-f]{64}$/i.test(expectedSha256)), 'digest');
  const source = path.join(sourceDir, file);
  const initial = fs.lstatSync(source, { bigint: true });
  check(same(initial, initial) && initial.size === BigInt(bytes), 'source');
  const id = crypto.randomUUID();
  const dir = path.join(root, id);
  const payload = path.join(dir, 'payload');
  const pending = path.join(dir, '.record');
  const lock = path.join(root, '.intake-lock');
  const owned = [];
  let made = false, committed = false;
  const stat = name => fs.lstatSync(name, { bigint: true });
  function create(name) {
    const fd = fresh(name);
    try {
      const identity = fs.fstatSync(fd, { bigint: true });
      owned.push({ name, identity });
      check((identity.mode & 0o777n) === 0o600n, 'permissions');
      return fd;
    } catch (error) { fs.closeSync(fd); throw error; }
  }
  function space(remaining) {
    const { bavail, bsize } = fs.statfsSync(root, { bigint: true });
    check(bsize > 0n && bavail * bsize >= BigInt(reserveBytes) + BigInt(remaining), 'space');
  }
  // Serialize cooperating writers. Nothing removes a lock it did not acquire.
  fs.mkdirSync(lock, { mode: 0o700 });
  try {
    space(BigInt(bytes) + 65536n);
    fs.mkdirSync(dir, { mode: 0o700 });
    made = true;
    const input = fs.openSync(source, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    let sha256, content, description;
    try {
      check(same(initial, fs.fstatSync(input, { bigint: true })), 'changed');
      const fd = create(payload);
      try {
        let remaining = bytes;
        sha256 = measure(input, bytes, chunk => {
          space(BigInt(remaining) + 16384n);
          write(fd, chunk);
          remaining -= chunk.length;
        });
        check(expectedSha256 === null || sha256 === expectedSha256.toLowerCase(), 'mismatch');
        fs.fsyncSync(fd);
        content = fs.fstatSync(fd, { bigint: true });
        check(measure(fd, bytes) === sha256, 'readback');
        check(same(initial, fs.fstatSync(input, { bigint: true })) &&
          same(initial, fs.lstatSync(source, { bigint: true })), 'changed');
      } finally { fs.closeSync(fd); }
    } finally { fs.closeSync(input); }
    const record = { schema: 'liferaft.private-artifact.v1', id, declared, bytes, sha256,
      expectedSha256, integrity: expectedSha256 === null ? 'measured' : 'matches-owner-value',
      sourceStatus: 'unknown', scanStatus: 'unknown', signerStatus: 'unknown',
      rightsStatus: 'unknown', visibility: 'private' };
    const data = Buffer.from(JSON.stringify(record) + '\n');
    const fd = create(pending);
    try {
      write(fd, data);
      fs.fsyncSync(fd);
      description = fs.fstatSync(fd, { bigint: true });
      check(measure(fd, data.length) === crypto.createHash('sha256').update(data).digest('hex'), 'record');
    } finally { fs.closeSync(fd); }
    syncDir(dir);
    syncDir(root);
    space(0);
    check(same(initial, stat(source)) && same(content, stat(payload)) &&
      same(description, stat(pending)), 'changed');
    // This exclusive link is the only commit point. Never overwrite another record.
    fs.linkSync(pending, path.join(dir, 'record.json'));
    committed = true;
    fs.unlinkSync(pending);
    syncDir(dir);
    return record;
  } catch (error) {
    if (committed) throw Error('private-record-visible-durability-uncertain: ' + id);
    for (const { name, identity } of owned.reverse()) {
      const current = fs.lstatSync(name, { bigint: true, throwIfNoEntry: false });
      if (current && current.dev === identity.dev && current.ino === identity.ino) fs.unlinkSync(name);
    }
    if (made && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
    throw error;
  } finally {
    try { fs.rmdirSync(lock); }
    catch { throw Error('lock-cleanup-failed: ' + (committed ? 'check-private-record ' + id : 'incomplete')); }
  }
}

module.exports = { intake };
