#!/usr/bin/env node
/* Puts a content package folder into one .lrpack file that the owner's phone can send to a Mini.

     node liferaft-shared/tools/make-lrpack.js FOLDER [OUT-FILE]

   FOLDER holds manifest.json, the files it lists, and manifest.sig if the publisher signed it. Every file is checked
   against the manifest first. Nothing is signed, changed or sent anywhere, and an existing file is never overwritten. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { checker } = require('../js/load-schemas');

const USAGE = 'Usage: node make-lrpack.js FOLDER [OUT-FILE]';

/* "LRPACK01", the sizes of the manifest and of its signature (4 bytes each, lowest first), then both. */
function head(manifest, signature) {
  const sizes = Buffer.alloc(16);
  sizes.write('LRPACK01', 0, 'latin1');
  sizes.writeUInt32LE(manifest.length, 8);
  sizes.writeUInt32LE(signature.length, 12);
  return Buffer.concat([sizes, manifest, signature]);
}

/* From memory, for tests. manifest: the exact text of manifest.json. files: the bytes of each listed file, by its path. */
function pack(manifest, files, signature) {
  const text = Buffer.from(manifest);
  return Buffer.concat([head(text, signature ? Buffer.from(signature) : Buffer.alloc(0))].concat(JSON.parse(text).files.map((one) => Buffer.from(files[one.path]))));
}

/* A source pack must contain real files, not links that could silently include
   material outside the selected folder. Check every component, including nested
   directories, before opening. This assumes a locally controlled, stable folder. */
function openInput(folder, name, optional = false) {
  const parts = name.split('/');
  let target = folder;
  for (const [index, part] of parts.entries()) {
    target = path.join(target, part);
    let stat;
    try { stat = fs.lstatSync(target); }
    catch (e) { if (optional && e.code === 'ENOENT') return null; throw e; }
    const last = index === parts.length - 1;
    if (last ? !stat.isFile() : !stat.isDirectory()) throw new Error(`${name}: package inputs must be regular files in real directories (no symbolic links).`);
  }
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error(`${name}: package input is not a regular file.`);
    return fd;
  } catch (e) { fs.closeSync(fd); throw e; }
}

function readSmall(folder, name, limit, optional = false) {
  const fd = openInput(folder, name, optional);
  if (fd === null) return Buffer.alloc(0);
  try {
    // Bound allocation even if the input has become larger since the directory check.
    const buffer = Buffer.alloc(limit + 1);
    let total = 0;
    while (total < buffer.length) {
      const got = fs.readSync(fd, buffer, total, buffer.length - total, null);
      if (!got) break;
      total += got;
    }
    if (total > limit) throw new Error(`${name} exceeds its allowed size.`);
    return buffer.subarray(0, total);
  } finally { fs.closeSync(fd); }
}

function read(folder) {
  const text = readSmall(folder, 'manifest.json', 96 * 1024);
  let manifest;
  try { manifest = JSON.parse(text.toString('utf8')); } catch (e) { throw new Error('manifest.json isn\'t JSON.'); }
  const problems = checker().validate('content-manifest.json', manifest);
  if (problems.length) throw new Error(`manifest.json is not valid at ${problems[0].path || '/'} (${problems[0].rule}).`);
  const names = new Set();
  for (const one of manifest.files) {
    const name = one.path.toLowerCase();
    if (name === 'manifest.json' || name === 'manifest.sig' || names.has(name)) throw new Error(`${one.path}: a memory card would mix this name up with another file.`);
    names.add(name);
  }
  const signature = readSmall(folder, 'manifest.sig', 80, true);
  return { manifest, text, signature };
}

/* A successful write may accept fewer bytes than requested. Do not report a
   package complete until its header and every payload block are fully written. */
function writeAll(fd, bytes) {
  for (let offset = 0; offset < bytes.length;) {
    const written = fs.writeSync(fd, bytes, offset, bytes.length - offset, null);
    if (written <= 0) throw new Error('Package write made no progress.');
    offset += written;
  }
}

/* Writes the file to a new path, checking each listed file against the manifest while copying it. */
function write(folder, out) {
  folder = fs.realpathSync(folder);
  const { manifest, text, signature } = read(folder);
  const target = out || `${manifest.id}-${manifest.version}.lrpack`;
  const block = Buffer.alloc(1 << 20);
  const to = fs.openSync(target, 'wx');
  try {
    try {
      writeAll(to, head(text, signature));
      for (const one of manifest.files) {
        const hash = crypto.createHash('sha256');
        const from = openInput(folder, one.path);
        let size = 0;
        try {
          // Even if a regular source grew after the manifest was made, never
          // copy more than its declared length into the new package.
          while (size < one.size) {
            const got = fs.readSync(from, block, 0, Math.min(block.length, one.size - size), null);
            if (!got) break;
            const bytes = block.subarray(0, got);
            hash.update(bytes);
            writeAll(to, bytes);
            size += got;
          }
          if (size !== one.size) throw new Error(`${one.path}: the manifest says ${one.size} bytes, the file has ${size}.`);
          // One extra byte is enough to reject an overlong source. Do not
          // hash or write this probe byte.
          if (fs.readSync(from, block, 0, 1, null)) throw new Error(`${one.path}: the manifest says ${one.size} bytes, the file exceeds that size.`);
          if (hash.digest('hex') !== one.sha256) throw new Error(`${one.path}: doesn't match its SHA-256 in the manifest.`);
        } finally { fs.closeSync(from); }
      }
    } finally { fs.closeSync(to); }
  } catch (e) {
    // Closing the output can itself report a storage error. The new path
    // must not survive any failed write or close.
    fs.unlinkSync(target);
    throw e;
  }
  return { target, manifest, signed: signature.length > 0 };
}

function main(args, say) {
  if (args.length < 1 || args.length > 2 || args[0].startsWith('--')) { say(USAGE); return 2; }
  try {
    const made = write(args[0], args[1]);
    say(`${made.target}: ${made.manifest.id} ${made.manifest.version}, ${made.manifest.files.length} files, ${made.signed ? 'with the publisher\'s signature' : 'not signed'}.`);
    return 0;
  } catch (e) {
    say(e.code === 'EEXIST' ? `${e.path} already exists. Choose another name.` : e.code === 'ENOENT' ? `Missing: ${e.path}` : e.message);
    return 1;
  }
}

module.exports = { pack, write, main };
if (require.main === module) process.exit(main(process.argv.slice(2), (line) => console.log(line)));
