'use strict';
/*
 * The firmware package: a folder with one signed list and the program files for each board. The list says which board, chip and
 * flash size each program is for, where each file goes, and which tests it passed. Nothing is written that isn't in the list.
 */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Plain, sha } = require('./tools');
const TRUST = path.join(__dirname, '..', 'trust.json');
const NAME = /^[a-z0-9][a-z0-9._-]{0,60}$/i;
const incomplete = () => new Plain('The Mini program in this installer is incomplete.', 'Get a fresh copy of the installer.');

/* Use the bytes that were actually checked. A file in a loaded package may have changed on disk. */
function verifiedFile(file) {
  let data;
  try { data = fs.readFileSync(file.path); } catch { throw incomplete(); }
  if (data.length !== file.size || sha(data) !== file.sha256) throw incomplete();
  return data;
}

function load(dir, trust = JSON.parse(fs.readFileSync(TRUST, 'utf8'))) {
  let text, signature;
  try { text = fs.readFileSync(path.join(dir, 'manifest.json')); signature = Buffer.from(fs.readFileSync(path.join(dir, 'manifest.sig'), 'utf8').trim(), 'base64'); }
  catch { throw new Plain('This installer has no Mini program inside.', 'Get a complete copy of the installer.'); }
  const channel = Object.keys(trust).find((c) => trust[c] && crypto.verify(null, text, { key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(trust[c], 'hex')]), format: 'der', type: 'spki' }, signature));
  if (!channel) throw new Plain('The Mini program in this installer is not genuine, or it was changed.', 'Do not use this copy. Get a fresh one from the person who gave it to you.');
  const m = JSON.parse(text);
  const bad = incomplete;
  if (m.schema !== 'liferaft.firmware-package/1' || m.channel !== channel) throw bad();
  for (const b of m.boards) {
    let end = 0;
    for (const f of [...b.files].sort((x, y) => x.offset - y.offset)) {
      if (!NAME.test(f.file) || !Number.isInteger(f.offset) || f.offset < end || f.offset % 4096) throw bad();
      end = f.offset + f.size;
      f.path = path.join(dir, b.id, f.file);
      verifiedFile(f);
    }
    if (end > b.flash_bytes || !NAME.test(b.id) || b.settings.offset % 4096 || b.settings.size % 4096) throw bad();
  }
  return { ...m, dir };
}
/* The complete contents of the flash after a fresh installation: everything that isn't in the list is empty. */
function whole(board) {
  const image = Buffer.alloc(board.flash_bytes, 255);
  for (const f of board.files) verifiedFile(f).copy(image, f.offset);
  return image;
}
function compareVersions(a, b) {
  const pa = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(a || ''), pb = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(b || '');
  if (!pa || !pb) return String(a).localeCompare(String(b));
  for (let i = 1; i <= 3; i++) if (+pa[i] !== +pb[i]) return +pa[i] - +pb[i];
  if (!pa[4] && !pb[4]) return 0;
  if (!pa[4]) return 1;
  if (!pb[4]) return -1;
  return pa[4].localeCompare(pb[4], undefined, { numeric: true });
}
/* Picks LR_FIRMWARE_DIR if set, or the newest valid firmware* package in HOME/installer without altering older folders in use. */
function latestDir(installerRoot, envDir = process.env.LR_FIRMWARE_DIR, trust) {
  if (envDir) return envDir;
  let entries = [];
  try { entries = fs.readdirSync(installerRoot, { withFileTypes: true }); } catch { return path.join(installerRoot, 'firmware'); }
  const valid = [];
  for (const e of entries) {
    if (!e.isDirectory() || (e.name !== 'firmware' && !e.name.startsWith('firmware-'))) continue;
    const candidate = path.join(installerRoot, e.name);
    try { const p = load(candidate, trust); valid.push({ dir: candidate, version: p.version }); } catch { /* ignore incomplete dir */ }
  }
  valid.sort((x, y) => compareVersions(y.version, x.version));
  return valid[0] ? valid[0].dir : path.join(installerRoot, 'firmware');
}
module.exports = { load, whole, verifiedFile, latestDir, compareVersions };
