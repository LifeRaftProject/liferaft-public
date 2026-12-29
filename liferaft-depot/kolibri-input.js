'use strict';
const { kolibriCandidate } = require('./discovery');

const SOURCE = 'https://studio.learningequality.org/api/public/v1/channels';
const MAX_BYTES = 6 * 1024 * 1024;
const MAX_CHANNELS = 256;
// Only the five required fields reach the preview. Drop known optional metadata.
const fields = new Set(['id', 'name', 'public', 'version', 'published_size',
  'language', 'included_languages', 'description', 'total_resource_count',
  'kind_count', 'last_published', 'icon_encoding', 'matching_tokens',
  'version_notes', 'library']);

function normalize(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item) ||
      Object.keys(item).some(key => !fields.has(key))) throw Error('shape');
  const { id, name, version, published_size } = item;
  if (typeof name !== 'string' || name.length > 120 || !name.trim() ||
      /[\p{C}\p{Zl}\p{Zp}]/u.test(name)) throw Error('label');
  // The channel list has no reliable subject field. Do not infer a curriculum.
  const row = { provider: 'kolibri', subject: 'Kolibri', title: name,
    id, public: item.public, version, published_size };
  kolibriCandidate(row);
  return Object.freeze(row);
}

// The caller supplies decoded response bytes. The URL labels the source only.
// No origin authentication, license determination, file download or approval.
function kolibriPages(source, bytes) {
  if (source !== SOURCE) throw Error('source');
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES) throw Error('response');
  let items;
  try {
    items = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw Error('response');
  }
  if (!Array.isArray(items) || items.length > MAX_CHANNELS) throw Error('response');
  const seen = new Set();
  const rows = items.map((item, index) => {
    let row;
    try {
      row = normalize(item);
    } catch {
      throw Error('channel ' + (index + 1));
    }
    if (seen.has(row.id)) throw Error('channel ' + (index + 1));
    seen.add(row.id);
    return row;
  });
  const pages = [];
  for (let i = 0; i < rows.length; i += 64) {
    const page = rows.slice(i, i + 64);
    if (Buffer.byteLength(JSON.stringify(page)) > 65536) throw Error('response');
    pages.push(page);
  }
  return pages;
}

module.exports = { kolibriPages };
