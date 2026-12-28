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

function read(folder) {
  const text = fs.readFileSync(path.join(folder, 'manifest.json'));
  if (text.length > 96 * 1024) throw new Error('manifest.json is larger than 96 KiB.');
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
  const signed = path.join(folder, 'manifest.sig');
  const signature = fs.existsSync(signed) ? fs.readFileSync(signed) : Buffer.alloc(0);
  if (signature.length > 80) throw new Error('manifest.sig is too large to be a signature.');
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
  const { manifest, text, signature } = read(folder);
  const target = out || `${manifest.id}-${manifest.version}.lrpack`;
  const to = fs.openSync(target, 'wx');
  const block = Buffer.alloc(1 << 20);
  try {
    writeAll(to, head(text, signature));
    for (const one of manifest.files) {
      const from = fs.openSync(path.join(folder, ...one.path.split('/')), 'r');
      const hash = crypto.createHash('sha256');
      let size = 0;
      try {
        for (let got; (got = fs.readSync(from, block, 0, block.length, null)) > 0;) { hash.update(block.subarray(0, got)); writeAll(to, block.subarray(0, got)); size += got; }
      } finally { fs.closeSync(from); }
      if (size !== one.size) throw new Error(`${one.path}: the manifest says ${one.size} bytes, the file has ${size}.`);
      if (hash.digest('hex') !== one.sha256) throw new Error(`${one.path}: doesn't match its SHA-256 in the manifest.`);
    }
  } catch (e) {
    fs.closeSync(to);
    fs.unlinkSync(target);
    throw e;
  }
  fs.closeSync(to);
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
