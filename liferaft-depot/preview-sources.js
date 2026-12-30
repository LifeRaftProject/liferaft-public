'use strict';

// node liferaft-depot/preview-sources.js [search] < choices.json
// node liferaft-depot/preview-sources.js --prepare N [--room-bytes B] < choices.json
// Input is a small, normalized metadata list. See preview-sources.test.js.
// Only render review text. Never forward discovery records to package planning.
const { create } = require('../liferaft-shared/js/schema');
const { kiwixCandidate, kolibriCandidate } = require('./discovery');

function record(properties) {
  return { type: 'object', required: Object.keys(properties), properties, additionalProperties: false };
}
const label = { type: 'string', minLength: 1, maxLength: 120 };
const positive = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const link = record({
  type: { const: 'application/x-zim' }, rel: { const: 'http://opds-spec.org/acquisition/open-access' },
  href: { type: 'string', maxLength: 300 }, length: label
});
const checker = create({
  'choice.json': { anyOf: [
    record({ provider: { const: 'kiwix' }, title: label, subject: label,
      links: { type: 'array', items: link, minItems: 1, maxItems: 1 },
      checksum: { type: 'string', maxLength: 400 } }),
    record({ provider: { const: 'kolibri' }, title: label, subject: label,
      id: label, public: { const: true }, version: positive, published_size: positive })
  ] }
});

function describe(row, number) {
  if (!checker.isValid('choice.json', row)) throw Error();
  for (const value of [row.title, row.subject]) {
    if (!value.trim() || /[\p{C}\p{Zl}\p{Zp}]/u.test(value)) throw Error();
  }
  const heading = '[' + number + '] ' + row.subject + ' | ' + row.title;
  if (row.provider === 'kiwix') {
    const book = kiwixCandidate(row, row.checksum);
    return { book, text: [heading, 'Kiwix ZIM · ' + book.download_bytes + ' bytes', book.source,
      'Expected SHA-256 (file unverified) ' + book.media_hash].join('\n') };
  }
  const channel = kolibriCandidate(row);
  return { text: [heading, 'Kolibri · version ' + channel.version + ' · ' + channel.channel_id,
    'Whole channel · ' + channel.published_size + ' bytes',
    'No file digest. Review resources in Kolibri under Device → Channels.'].join('\n') };
}

// Only validated discovery metadata reaches this point. No files or devices are inspected.
function preparation(book, room) {
  if (!book) return [
    'Use Kolibri separately. Life Raft cannot import a channel.',
    '1. Confirm the channel ID, version and permission for each lesson in Kolibri.',
    '2. Check space on the Kolibri device. The channel total may exceed your selected topic.',
    '3. Import the permitted topic in Kolibri while connected. Try a lesson offline.'
  ];
  const filename = book.source.split('/').pop();
  // Full Hub owner uploads keep at most 100 stem characters (core/src/own.rs).
  if (filename.slice(0, -4).length > 100) return [
    'Stop. The Hub would shorten this filename and could lose the edition date.',
    'Choose an edition with a shorter name or review a unique local name before transfer.'
  ];
  if (room !== undefined && room < book.download_bytes) return [
    'Stop. Your Full Hub space estimate is short by ' + (book.download_bytes - room) + ' bytes.',
    'Choose a smaller edition or check available space again.'
  ];
  return [
    'Prepare one .zim for the Full Hub',
    '1. Confirm the dated filename, size and SHA-256 with the publisher. Stop if rights or source are unclear.',
    '2. Check space on the sending device and the room shown on the Hub’s Add a file page.' +
      (room === undefined ? '' : ' Your Hub estimate is ' + room + ' bytes. Recheck before transfer.'),
    '3. Obtain the permitted file separately. Compare its exact byte count and SHA-256 locally with the publisher’s values. Stop on any mismatch.',
    '4. In Library → Add your own files (or Your own files), choose the .zim under File and select Add it. Resume only with the identical file.',
    '5. To share, open What Guests See, tick the book, review all selections and choose Save what guests see.',
    '6. Stay on Hub Wi-Fi without internet. In a fresh guest session, open an article and follow a link offline.'
  ];
}

const PROVIDERS = new Set(['kiwix', 'kolibri']);
const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;
const OPTIONS = new Set(['provider', 'language']);

function parseSearch(args) {
  if (!Array.isArray(args) || !args.every(a => typeof a === 'string')) throw Error('bad args');
  const seen = new Set();
  const words = [];
  const out = { query: '', provider: null, language: null };
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token.startsWith('--')) { words.push(token); continue; }
    const name = token.slice(2);
    if (!OPTIONS.has(name)) throw Error('unknown option');
    if (seen.has(name)) throw Error('duplicate option');
    seen.add(name);
    const value = args[++i];
    if (typeof value !== 'string' || value.startsWith('--') || !/^[A-Za-z0-9-]+$/.test(value)) {
      throw Error('malformed option');
    }
    const lower = value.toLowerCase();
    if (name === 'provider') {
      if (!PROVIDERS.has(lower)) throw Error('bad provider');
      out.provider = lower;
    } else {
      if (lower.length > 35 || !LANGUAGE.test(lower)) throw Error('bad language');
      out.language = lower;
    }
  }
  out.query = words.join(' ').trim().toLowerCase();
  return out;
}

function filtered(row, index, filters) {
  const { query = '', provider = null, language = null } = filters;
  const hasLanguage = Object.prototype.hasOwnProperty.call(row, 'language');
  if (hasLanguage && (typeof row.language !== 'string' || row.language.length > 35 || !/^[A-Za-z0-9-]+$/.test(row.language) || !LANGUAGE.test(row.language.toLowerCase()))) {
    throw Error('bad language');
  }
  const rest = { ...row };
  delete rest.language;
  const choice = describe(rest, index + 1);
  if (hasLanguage) choice.text += '\nLanguage: ' + row.language.toLowerCase();
  const q = query.toLowerCase();
  const ok = (provider === null || row.provider === provider)
    && (language === null || row.language?.toLowerCase() === language)
    && [row.title, row.subject].some(s => s.toLowerCase().includes(q));
  return ok ? choice : null;
}


function usage() {
  console.error('Filter with --provider kiwix|kolibri and --language TAG. Choose a listed number with --prepare N. For ZIM only, optionally add --room-bytes B for usable Hub space.');
  process.exitCode = 1;
}

async function main() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 65536) throw Error();
    chunks.push(chunk);
  }
  const rows = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  if (!Array.isArray(rows) || rows.length > 64) throw Error();
  const args = process.argv.slice(2);
  const prepare = args[0] === '--prepare';
  let filters;
  try { filters = parseSearch(prepare ? [] : args); } catch { return usage(); }
  const choices = [];
  for (const [index, row] of rows.entries()) {
    try {
      const choice = filtered(row, index, filters);
      if (choice) choices.push(choice);
    } catch {
      console.error('Check record ' + (index + 1) + ' against the provider metadata.');
      process.exitCode = 1;
      return;
    }
  }
  let output;
  if (prepare) {
    if (![2, 4].includes(args.length) || !/^[1-9][0-9]?$/.test(args[1])) return usage();
    const selected = choices[Number(args[1]) - 1];
    if (!selected) return usage();
    let room;
    if (args.length === 4) {
      if (!selected.book || args[2] !== '--room-bytes' || !/^(0|[1-9][0-9]{0,15})$/.test(args[3])) return usage();
      room = Number(args[3]);
      if (!Number.isSafeInteger(room)) return usage();
    }
    output = selected.text + '\n\n' + preparation(selected.book, room).join('\n');
  } else {
    output = choices.map(choice => choice.text).join('\n\n') +
      '\n\nFor manual steps, replace the search with --prepare N. Use the bracketed number from this same list.' +
      (choices.some(c => c.book) ? '\nFor ZIM, optionally add --room-bytes B with usable Hub space in bytes.' : '');
  }
  if (!choices.length) return console.log('No matching sources. Try a title or subject.');
  console.log('Preview only. Nothing downloaded or shared. Confirm the supplied metadata with the provider.');
  console.log('Rights review required for every item. Check license, media credits and permission to share.\n');
  console.log(output);
}

main().catch(() => {
  console.error('Check the source list. Use a UTF-8 JSON array of up to 64 records and 64 KiB.');
  process.exitCode = 1;
});
