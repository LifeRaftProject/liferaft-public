'use strict';

// Offline preparation on the owner's computer. No query, payload, or active index.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { searchBooks } = require('./book-catalog');
const { MAX_BYTES } = require('./gutenberg-csv');

const PAGE = 2 * 1024 * 1024;
const ROWS = 4096;
const MAX_PAGES = 128;
const VERSION = 'hub-gutenberg-text-v1';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value) + '\n');
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 150000;
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

function requireValid(ok) {
  if (!ok) throw Error('Invalid catalog snapshot');
}

function text(s, max) {
  return typeof s === 'string' && s.length <= max && Buffer.byteLength(s) <= max &&
    s.trim().length > 0 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s);
}

// Match the seven fields accepted by the proposed Rust Catalog::parse.
function project(row) {
  const { id, title, authors, languages, subjects, shelves, display_adjusted } = row;
  if (!Number.isInteger(id) || id < 1 || id > 0xffffffff || !text(title, 512) ||
      typeof display_adjusted !== 'boolean' ||
      ![authors, subjects, shelves].every(a => Array.isArray(a) && a.length <= 16 &&
        a.every(s => text(s, 256))) ||
      !Array.isArray(languages) || languages.length > 8 ||
      !languages.every(s => typeof s === 'string' && /^[a-zA-Z]{2,3}$/.test(s))) return null;
  const line = json({ id, title, authors, languages, subjects, shelves, display_adjusted });
  return line.length <= 8193 ? line : null;
}

function encodeCandidate(row) {
  requireValid(row?.provider === 'gutenberg-csv' && row.declared_rights === 'unknown' &&
    row.rights === 'review-required' && row.rights_verified === false &&
    row.drm_verified === false && row.digest_verified === false && row.formats === null &&
    row.download_bytes === null && row.sha256 === null);
  return project(row);
}

function prepare(bytes, writePage) {
  requireValid(Buffer.isBuffer(bytes) && bytes.length <= MAX_BYTES);
  const { scanned, invalid, excluded, books } = searchBooks(bytes, {}, 'gutenberg-csv');
  const pages = [];
  let lines = [], size = 0, skipped = 0, first, last = 0;
  function flush() {
    if (!size) return;
    requireValid(pages.length < MAX_PAGES);
    const data = Buffer.concat(lines, size);
    pages.push({ first, last, rows: lines.length, bytes: size, sha256: digest(data) });
    writePage(pages.length, data);
    lines = [];
    size = 0;
  }
  for (const book of books) {
    const line = encodeCandidate(book);
    if (!line) { skipped++; continue; }
    requireValid(book.id > last);
    if (lines.length === ROWS || size + line.length > PAGE) flush();
    if (!size) first = book.id;
    last = book.id;
    lines.push(line);
    size += line.length;
  }
  flush();
  requireValid(pages.length > 0);
  return json({ version: VERSION, source_sha256: digest(bytes), rights: 'unknown',
    scanned, invalid, excluded, skipped, pages });
}

// Call with bounded buffers and an independently retained local manifest digest.
// Return only the checked JSON Lines page. No file paths come from metadata.
function verifyPage(manifest, expected, number, data) {
  requireValid(Buffer.isBuffer(manifest) && manifest.length <= 65536 && hash(expected) &&
    digest(manifest) === expected && Buffer.isBuffer(data) && data.length <= PAGE);
  const m = JSON.parse(manifest.toString('utf8'));
  requireValid(m?.version === VERSION && m.rights === 'unknown' && hash(m.source_sha256) &&
    [m.scanned, m.invalid, m.excluded, m.skipped].every(count) &&
    Array.isArray(m.pages) && m.pages.length <= MAX_PAGES &&
    Number.isInteger(number) && number >= 1 && number <= m.pages.length);
  let end = 0, total = m.invalid + m.excluded + m.skipped;
  const pages = m.pages.map(({ first, last, rows, bytes, sha256 }) => {
    requireValid(Number.isInteger(first) && first > end && Number.isInteger(last) &&
      last <= 0xffffffff && last >= first && count(rows) && rows > 0 &&
      rows <= Math.min(ROWS, last - first + 1) && Number.isInteger(bytes) &&
      bytes > 0 && bytes <= PAGE && hash(sha256));
    total += rows;
    end = last;
    return { first, last, rows, bytes, sha256 };
  });
  const { version, source_sha256, rights, scanned, invalid, excluded, skipped } = m;
  requireValid(total === scanned &&
    json({ version, source_sha256, rights, scanned, invalid, excluded, skipped, pages }).equals(manifest));
  const p = pages[number - 1];
  requireValid(data.length === p.bytes && digest(data) === p.sha256);
  let at = 0, previous = 0;
  for (let i = 0; i < p.rows; i++) {
    const next = data.indexOf(10, at);
    requireValid(next >= at && next - at <= 8192);
    const line = data.subarray(at, next + 1);
    const row = JSON.parse(line.toString('utf8'));
    requireValid(project(row)?.equals(line) && row.id > previous && (i || row.id === p.first));
    previous = row.id;
    at = next + 1;
  }
  requireValid(at === data.length && previous === p.last);
  return data;
}

function syncPath(path, data) {
  const fd = data === undefined
    ? fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY)
    : fs.openSync(path, 'wx', 0o400);
  try {
    if (data !== undefined) fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

async function main() {
  requireValid(process.argv.length === 3 && process.argv[2] === '--prepare' && process.getuid);
  const dir = fs.statSync('.');
  requireValid(dir.uid === process.getuid() && !(dir.mode & 0o077));
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    requireValid(length <= MAX_BYTES);
    chunks.push(chunk);
  }
  const temporary = fs.mkdtempSync('.draft-');
  const destination = temporary.replace('.draft-', 'books-');
  const write = (name, data) => syncPath(temporary + '/' + name, data);
  let manifest;
  try {
    manifest = prepare(Buffer.concat(chunks, length), (i, page) => write(i + '.jsonl', page));
    write('manifest.json', manifest);
    syncPath(temporary);
    // Single writer in a private directory. This precheck is not a lock.
    requireValid(!fs.existsSync(destination));
    fs.renameSync(temporary, destination);
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
  // The complete directory is visible now. Never remove it on a later error.
  try {
    syncPath('.');
  } catch {
    console.error('Snapshot renamed to ' + destination +
      ' but parent sync failed. Durability is uncertain. Keep the previous snapshot and verify before use.');
    process.exitCode = 1;
    return;
  }
  const { scanned, excluded, invalid, skipped, pages } = JSON.parse(manifest);
  console.log(JSON.stringify({ destination, manifest_sha256: digest(manifest), scanned,
    excluded, invalid, skipped, pages: pages.length, retained: scanned - excluded - invalid - skipped }));
}

module.exports = { prepare, verifyPage, encodeCandidate };
if (require.main === module) main().catch(() => {
  console.error('Preparation failed. Check the private working folder, input and limits.');
  process.exitCode = 1;
});
