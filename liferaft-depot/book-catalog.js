'use strict';

// Local metadata only. https://gutendex.com/ documents the /books response.
// Never trust a file URL, rights decision or approval from discovery input.
const { catalogRows } = require('./gutenberg-csv');
const TYPES = new Map([
  ['application/epub+zip', 'epub'], ['application/pdf', 'pdf'], ['text/plain', 'txt']
]);

// English catalog headings, independent of the language of the book.
// These are topic hints. They do not establish suitability for a reader.
const TOPICS = new Map([
  ['religion', /\b(religions?|religious|theology|scriptures?|sacred texts?)\b/u],
  ['children', /\b(children['’]s|juvenile|young readers|picture books?)\b/u],
  ['education', /\b(education|educational|teaching|textbooks?|schools?|study and teaching)\b/u],
  ['fiction', /\b(fiction|novels?|short stories)\b/u]
]);

function check(ok) {
  if (!ok) throw Error('metadata');
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function label(value, max = 512) {
  check(typeof value === 'string' && value.length <= max);
  const plain = value.replace(/[\r\n\t ]+/g, ' ').trim().normalize('NFC');
  check(plain && !/[\p{C}\p{Zl}\p{Zp}]/u.test(plain));
  return plain;
}

function list(values, convert, max = 128) {
  check(Array.isArray(values) && values.length <= max);
  return [...new Set(values.map(value => convert(value)))].sort();
}

function language(code) {
  check(typeof code === 'string' && /^[a-zA-Z]{2,3}$/.test(code));
  return code.toLowerCase();
}

function formats(map) {
  check(object(map) && Object.keys(map).length <= 64);
  const found = new Set();
  for (const [key, value] of Object.entries(map)) {
    check(key.length <= 160 && typeof value === 'string' && value.length <= 2048);
    const type = TYPES.get(key.split(';', 1)[0].trim().toLowerCase());
    // A MIME declaration only. Never preserve or follow the supplied link.
    if (type && value.trim()) found.add(type);
  }
  return [...found].sort();
}

function row(book, csv) {
  const { id, copyright, media_type } = book;
  check((csv || [true, false, null].includes(copyright)) && typeof media_type === 'string');
  if ((!csv && copyright !== false) || media_type !== 'Text') return null;
  // Some official CSV labels include soft hyphens, directional marks,
  // zero-width spaces or two legacy C1 controls. Normalize display only.
  // Never guess the original glyph or treat adjusted labels as edition IDs.
  let adjusted = false;
  function display(value, max) {
    if (!csv) return label(value, max);
    const safe = value.replace(/[\u00ad\u200b\u200e\u200f]/g, '').replace(/[\u0097\u009c]/g, '\ufffd');
    if (safe !== value) adjusted = true;
    return label(safe, max);
  }
  const title = display(book.title, 1024);
  const translators = csv ? [] : list(book.translators ?? [], person => label(person.name), 64);
  const authors = list(book.authors, author => display(author.name), 64);
  const languages = list(book.languages, language, 32);
  const subjects = list(book.subjects, display);
  const shelves = list(book.bookshelves, display);
  const headings = [...subjects, ...shelves].map(s => s.toLowerCase());
  const topics = [];
  for (const [name, pattern] of TOPICS) {
    if (headings.some(h => pattern.test(name === 'fiction' ? h.replace(/\bnon[- ]fiction\b/g, '') : h))) {
      topics.push(name);
    }
  }
  return {
    id, title, authors, translators, languages, subjects, shelves, topics,
    display_adjusted: adjusted,
    issued: csv && book.issued ? label(book.issued, 32) : null,
    formats: csv ? null : formats(book.formats),
    provider: csv ? 'gutenberg-csv' : 'gutendex', landing_page: 'https://www.gutenberg.org/ebooks/' + id,
    declared_rights: csv ? 'unknown' : 'public-domain-us', rights: 'review-required', rights_verified: false,
    download_bytes: null, sha256: null, digest_verified: false, drm_verified: false
  };
}

function* gutendexRows(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= 4 * 1024 * 1024);
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw Error('metadata');
  }
  const pages = Array.isArray(data) ? data : [data];
  check(pages.length > 0 && pages.length <= 64);
  for (const page of pages) {
    check(object(page) && Array.isArray(page.results) && page.results.length <= 32 &&
      Number.isSafeInteger(page.count) && page.count >= page.results.length &&
      [page.next, page.previous].every(link => link === null || (typeof link === 'string' && link.length <= 2048)));
    yield* page.results;
  }
}

// Pass only a supplied local catalog. No reader, package, or download authority.
function searchBooks(bytes, filters = {}, source = 'gutenberg-csv') {
  const csv = source === 'gutenberg-csv';
  check(csv || source === 'gutendex');
  const allowed = ['search', 'topic', 'genre', 'translation', 'tradition', 'language', 'format'];
  check(object(filters) && Object.keys(filters).every(k => allowed.includes(k)));
  const f = Object.create(null);
  for (const [key, value] of Object.entries(filters)) {
    if (key === 'tradition') {
      f.tradition = list(value, term => label(term, 80).toLowerCase(), 16);
      check(f.tradition.length);
    } else f[key] = label(value, 128).toLowerCase();
  }
  if (f.topic) check(TOPICS.has(f.topic));
  if (f.language) language(f.language);
  if (f.format) check(['epub', 'pdf', 'txt'].includes(f.format));
  const seen = new Set();
  const books = [];
  let excluded = 0;
  let invalid = 0;
  for (const item of csv ? catalogRows(bytes) : gutendexRows(bytes)) {
    check(object(item) && Number.isSafeInteger(item.id) && item.id > 0 && !seen.has(item.id));
    seen.add(item.id);
    let book;
    try {
      book = row(item, csv);
    } catch {
      if (!csv) throw Error('metadata');
      // An unfamiliar label in a large catalog must not hide all other rows.
      invalid++;
      continue;
    }
    if (!book) {
      excluded++;
      continue;
    }
    const headings = [...book.subjects, ...book.shelves];
    if (f.language && !book.languages.includes(f.language)) continue;
    if (f.format && !book.formats?.includes(f.format)) continue;
    if (f.topic && !book.topics.includes(f.topic)) continue;
    if (f.genre && !headings.some(h => h.toLowerCase().includes(f.genre))) continue;
    if (f.tradition && !f.tradition.some(term =>
      [book.title, ...headings].some(value => value.toLowerCase().includes(term)))) continue;
    if (f.translation && ![book.title, ...book.translators, ...headings]
      .some(value => value.toLowerCase().includes(f.translation))) continue;
    if (f.search) {
      const haystack = [book.title, ...book.authors, ...book.translators, ...headings].join(' ').toLowerCase();
      if (!f.search.split(' ').every(term => haystack.includes(term))) continue;
    }
    books.push(book);
  }
  books.sort((a, b) => a.id - b.id);
  return { scanned: seen.size, excluded, invalid, books };
}

module.exports = { searchBooks };
