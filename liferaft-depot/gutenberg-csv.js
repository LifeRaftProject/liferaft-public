'use strict';

// https://www.gutenberg.org/ebooks/offline_catalogs.html
// The weekly pg_catalog.csv contains descriptions, no file list or rights field.
const { gunzipSync } = require('node:zlib');
const MAX_BYTES = 48 * 1024 * 1024;
const HEADER = 'Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves';

function check(ok) {
  if (!ok) throw Error('catalog');
}

// Quoted commas, doubled quotes and newlines are significant in titles.
function* records(text) {
  let row = [], start = 0, quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    check(i - start <= 32768);
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') i++;
        else {
          quoted = false;
          closed = true;
        }
      }
      continue;
    }
    if (c === ',' || c === '\r' || c === '\n' || i === text.length) {
      check(row.length < 9);
      row.push(closed ? text.slice(start + 1, i - 1).replace(/""/g, '"') : text.slice(start, i));
      closed = false;
      if (c !== ',') {
        if (row.length > 1 || i > start) yield row;
        row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
      start = i + 1;
    } else if (c === '"' && i === start) {
      quoted = true;
    } else {
      check(!closed && c !== '"');
    }
  }
  check(!quoted);
}

function* catalogRows(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= MAX_BYTES);
  if (bytes[0] === 31 && bytes[1] === 139) {
    check(bytes.length <= 12 * 1024 * 1024);
    bytes = gunzipSync(bytes, { maxOutputLength: MAX_BYTES });
  }
  const rows = records(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const header = rows.next().value;
  check(header && header.length === 9 && header.join(',') === HEADER);
  let count = 0;
  const split = value => value.split(';').map(v => v.trim()).filter(Boolean);
  for (const row of rows) {
    check(++count <= 150000 && row.length === 9);
    const [number, type, issued, title, language, authors, subjects, , shelves] = row;
    check(/^[1-9][0-9]{0,14}$/.test(number));
    yield { id: Number(number), media_type: type, issued, title,
      languages: language.split(/[,;]/).map(v => v.trim()).filter(Boolean),
      authors: split(authors).map(name => ({ name })), subjects: split(subjects), bookshelves: split(shelves) };
  }
}

module.exports = { catalogRows, MAX_BYTES };
