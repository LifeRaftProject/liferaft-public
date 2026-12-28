#!/usr/bin/env node
'use strict';
/* Local review files only. No translation service, runtime installation or user content. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TextDecoder } = require('node:util');

const SURFACES = Object.freeze(['admin', 'common', 'guest', 'owner', 'setup']);
const SCHEMA = 'liferaft.mini-ui-translation-draft/1';
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TEXT = 4096;
const MAX_ENTRIES = 4096;
const KEY = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/;
const ATTRIBUTION = /(?:^|[._])(?:author|authors|attribution|credit|credits|creator|copyright)(?:[._]|$)/i;
const ATTRIBUTION_TEXT = /\b(?:created by|authored by|written by|copyright|all rights reserved)\b|©/i;
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF<>]/u;
const hash = value => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const fail = message => { throw new Error(message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));

function decode(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES) fail('JSON size limit exceeded');
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { fail('Invalid UTF-8'); }
}

/* JSON.parse establishes syntax; this lexical pass also detects duplicate object
   fields (including escaped equivalent keys) before any parsed value is trusted. */
function parse(bytes) {
  const text = decode(bytes);
  let result;
  try { result = JSON.parse(text); } catch { fail('Invalid JSON'); }
  const stack = [];
  const tokens = /"(?:\\[\s\S]|[^"\\])*"|[{}\[\],:]|true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const match of text.matchAll(tokens)) {
    const token = match[0], top = stack[stack.length - 1];
    if (top?.keys && top.key && token[0] === '"') {
      const key = JSON.parse(token);
      if (top.keys.has(key)) fail('Duplicate JSON field');
      top.keys.add(key); top.key = false;
    } else if (token === '{' || token === '[') {
      if (stack.length >= 8) fail('JSON nesting limit exceeded');
      stack.push(token === '{' ? { keys: new Set(), key: true } : {});
    } else if (token === '}' || token === ']') stack.pop();
    else if (token === ',' && top?.keys) top.key = true;
  }
  return result;
}

function canonicalLocale(input) {
  if (typeof input !== 'string' || input.length > 64 || !/^[A-Za-z0-9-]+$/.test(input)) fail('Invalid target locale');
  let tag;
  try { [tag] = Intl.getCanonicalLocales(input); } catch { fail('Invalid target locale'); }
  // This version accepts language/script/region/variant, not private use or
  // Unicode extensions. Locale identifiers are not arbitrary filenames.
  const primary = tag.split('-')[0];
  if (!/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?(?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*$/.test(tag) ||
      tag === 'en' || ['und','mul','zxx','mis'].includes(primary) || /^q[a-t][a-z]$/.test(primary)) fail('Unsupported target locale');
  return tag;
}

function placeholders(value) {
  const token = /\{\{address\}\}|\{[a-z_]+\}/g;
  const found = value.match(token) || [];
  if (/[{}]/.test(value.replace(token, ''))) fail('Malformed placeholder');
  return found.sort();
}

function checkedText(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_TEXT || UNSAFE.test(value)) fail('Invalid text');
  placeholders(value);
  return value;
}

function sourceInventory(catalogs) {
  if (!exact(catalogs, SURFACES)) fail('Expected only the five static English catalogs');
  const entries = [], excluded = [];
  for (const surface of SURFACES) {
    const catalog = catalogs[surface];
    if (!object(catalog)) fail('Invalid English catalog');
    for (const key of Object.keys(catalog).sort()) {
      if (!KEY.test(key) || key.length > 128) fail('Invalid catalog key');
      const id = surface + ':' + key;
      if (typeof catalog[key] !== 'string') fail('Invalid English catalog text');
      // Existing creator/attribution literals outside catalogs are not read at
      // all. If a catalog later adds such a field, omit its text and identifier.
      if (ATTRIBUTION.test(key) || ATTRIBUTION_TEXT.test(catalog[key])) { excluded.push(surface); continue; }
      const source = checkedText(catalog[key]);
      entries.push({ id, source, sourceSha256: hash(source) });
      if (entries.length > MAX_ENTRIES) fail('Catalog entry limit exceeded');
    }
  }
  if (!entries.length) fail('Empty catalog inventory');
  return { entries, excludedCount: excluded.length,
    sourceSetSha256: hash(JSON.stringify(entries.map(({ id, sourceSha256 }) => [id, sourceSha256]))) };
}

function makeDraft(catalogs, target) {
  const inventory = sourceInventory(catalogs);
  return { schema: SCHEMA, sourceLocale: 'en', targetLocale: canonicalLocale(target),
    status: 'draft', sourceSetSha256: inventory.sourceSetSha256,
    entries: inventory.entries.map(entry => ({ ...entry, translation: null })) };
}

function validateDraft(catalogs, draft) {
  if (!exact(draft, ['schema','sourceLocale','targetLocale','status','sourceSetSha256','entries']) ||
      draft.schema !== SCHEMA || draft.sourceLocale !== 'en' || draft.status !== 'draft' ||
      draft.targetLocale !== canonicalLocale(draft.targetLocale)) fail('Invalid draft envelope');
  const inventory = sourceInventory(catalogs);
  if (draft.sourceSetSha256 !== inventory.sourceSetSha256 || !Array.isArray(draft.entries) ||
      draft.entries.length !== inventory.entries.length) fail('Draft source set does not match this checkout');
  const expected = new Map(inventory.entries.map(entry => [entry.id, entry]));
  let filled = 0;
  for (const entry of draft.entries) {
    if (!exact(entry, ['id','source','sourceSha256','translation']) || typeof entry.id !== 'string' || !expected.has(entry.id)) fail('Unknown or duplicate draft entry');
    const prior = expected.get(entry.id); expected.delete(entry.id);
    if (entry.source !== prior.source || entry.sourceSha256 !== prior.sourceSha256) fail('Draft source entry changed');
    if (entry.translation !== null) {
      const translated = checkedText(entry.translation);
      if (JSON.stringify(placeholders(translated)) !== JSON.stringify(placeholders(prior.source))) fail('Translation placeholder mismatch');
      filled++;
    }
  }
  if (expected.size) fail('Missing draft entries');
  return { schema: SCHEMA, targetLocale: draft.targetLocale, status: 'draft',
    sourceSetSha256: inventory.sourceSetSha256, total: inventory.entries.length, filled,
    missing: inventory.entries.length - filled, excludedCount: inventory.excludedCount };
}

/* Fixed repository-relative paths only. No user-supplied catalog path. */
function readCatalogs() {
  const root = path.join(__dirname, '..', 'src', 'locales');
  const result = {};
  for (const surface of SURFACES) {
    const file = path.join(root, surface + '.en.json');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) fail('Invalid English catalog file');
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      if (!fs.fstatSync(fd).isFile()) fail('Invalid English catalog file');
      result[surface] = parse(readBounded(fd));
    } finally { fs.closeSync(fd); }
  }
  return result;
}

function readBounded(fd) {
  const buffer = Buffer.alloc(65536), chunks = [];
  let size = 0;
  for (;;) {
    const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, MAX_BYTES + 1 - size), null);
    if (!count) break;
    size += count;
    if (size > MAX_BYTES) fail('JSON size limit exceeded');
    chunks.push(Buffer.from(buffer.subarray(0, count)));
  }
  return Buffer.concat(chunks, size);
}

function main(args) {
  if (!((args[0] === 'export' && args.length === 2) || (args[0] === 'validate' && args.length === 1))) fail('Usage: locale-pack.js export LOCALE | validate (draft on stdin)');
  const catalogs = readCatalogs();
  const result = args[0] === 'export' ? makeDraft(catalogs, args[1]) : validateDraft(catalogs, parse(readBounded(0)));
  const output = JSON.stringify(result, null, 2) + '\n';
  if (Buffer.byteLength(output) > MAX_BYTES) fail('JSON size limit exceeded');
  process.stdout.write(output);
}

module.exports = { makeDraft, validateDraft, sourceInventory, canonicalLocale, parse, readCatalogs, MAX_BYTES };
if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error('Draft rejected: ' + (error.code ? 'Local file access failed' : error.message)); process.exitCode = 1; }
}
