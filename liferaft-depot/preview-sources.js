'use strict';

// node liferaft-depot/preview-sources.js [search] < choices.json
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

function describe(row) {
  if (!checker.isValid('choice.json', row)) throw Error();
  for (const value of [row.title, row.subject]) {
    if (!value.trim() || /[\p{C}\p{Zl}\p{Zp}]/u.test(value)) throw Error();
  }
  const heading = row.subject + ' | ' + row.title;
  if (row.provider === 'kiwix') {
    const book = kiwixCandidate(row, row.checksum);
    return [heading, 'Kiwix ZIM · ' + book.download_bytes + ' bytes', book.source,
      'Expected SHA-256 (file unverified) ' + book.media_hash].join('\n');
  }
  const channel = kolibriCandidate(row);
  return [heading, 'Kolibri · version ' + channel.version + ' · ' + channel.channel_id,
    'Whole channel · ' + channel.published_size + ' bytes',
    'No file digest. Review resources in Kolibri under Device → Channels.'].join('\n');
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
  const query = process.argv.slice(2).join(' ').trim().toLowerCase();
  const choices = [];
  for (const [index, row] of rows.entries()) {
    try {
      const text = describe(row);
      if ([row.title, row.subject].some(s => s.toLowerCase().includes(query))) choices.push(text);
    } catch {
      console.error('Check record ' + (index + 1) + ' against the provider metadata.');
      process.exitCode = 1;
      return;
    }
  }
  if (!choices.length) return console.log('No matching sources. Try a title or subject.');
  console.log('Preview only. Nothing downloaded or shared.');
  console.log('Rights review required for every item. Check license, media credits and permission to share.\n');
  console.log(choices.join('\n\n'));
}

main().catch(() => {
  console.error('Check the source list. Use a UTF-8 JSON array of up to 64 records and 64 KiB.');
  process.exitCode = 1;
});
