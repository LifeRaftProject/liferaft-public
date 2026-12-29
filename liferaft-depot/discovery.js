'use strict';

// Discovery only. These records are neither signed Depot entries nor approval.
// Accept normalized JSON records only. Keep catalog policy out of provider data.
function record(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  for (const key in value) {
    if (!Object.hasOwn(value, key) || !fields.includes(key)) return false;
  }
  return true;
}

function text(value, limit) {
  return typeof value === 'string' && value.length > 0 && value.length <= limit;
}

function metadata(value, provider, fields) {
  return record(value, ['provider', 'title', 'subject', ...fields]) &&
    (!Object.hasOwn(value, 'provider') || value.provider === provider) &&
    ['title', 'subject'].every(key => !Object.hasOwn(value, key) || text(value[key], 120));
}

// https://opds.library.kiwix.org/catalog/v2/entries
// Pass one Atom entry with direct <link> attributes in links.
function kiwixCandidate(entry, checksum) {
  if (!metadata(entry, 'kiwix', ['links', 'checksum'])) throw Error('entry');
  const { links } = entry;
  if (!Array.isArray(links) || links.length > 16) throw Error('acquisition-link');
  let acquisition;
  for (const link of links) {
    if (!record(link, ['rel', 'type', 'href', 'length']) || !text(link.type, 120) ||
        (Object.hasOwn(link, 'rel') && !text(link.rel, 120))) throw Error('acquisition-link');
    if (link.rel === 'http://opds-spec.org/acquisition/open-access' && link.type === 'application/x-zim') {
      if (acquisition) throw Error('acquisition-link');
      acquisition = link;
    } else if ((Object.hasOwn(link, 'href') && !text(link.href, 300)) ||
               (Object.hasOwn(link, 'length') && !text(link.length, 16))) {
      throw Error('acquisition-link');
    }
  }
  if (!acquisition) throw Error('acquisition-link');
  const { href, length } = acquisition;
  const match = text(href, 300) &&
    /^https:\/\/lb\.download\.kiwix\.org\/zim\/[a-zA-Z0-9_-]+\/([a-zA-Z0-9][a-zA-Z0-9._-]*_\d{4}-(?:0[1-9]|1[0-2])[a-z]?\.zim)$/.exec(href);
  if (!match || match[0] !== href || Buffer.byteLength(match[1], 'utf8') > 200) throw Error('edition-url');
  if (!text(length, 16) || !/^[1-9][0-9]*$/.test(length) ||
      !Number.isSafeInteger(Number(length))) throw Error('length');
  // 64 hex digits, two spaces, filename and optional CRLF.
  const digest = text(checksum, 308) &&
    /^([a-f0-9]{64})  ([a-zA-Z0-9._-]+)\r?\n?$/.exec(checksum);
  if (!digest || digest[2] !== match[1] ||
      (Object.hasOwn(entry, 'checksum') && entry.checksum !== checksum)) throw Error('edition-checksum');
  return Object.freeze({
    reader: 'kiwix', rights: 'review-required', source: href,
    download_bytes: Number(length), media_hash: digest[1], digest_verified: false
  });
}

// https://studio.learningequality.org/api/public/v1/channels
// This listing describes a whole channel, not a downloadable file.
function kolibriCandidate(channel) {
  if (!metadata(channel, 'kolibri', ['public', 'id', 'version', 'published_size']) ||
      channel.public !== true || !text(channel.id, 32) ||
      !/^[0-9a-f]{32}$/.test(channel.id) ||
      !Number.isSafeInteger(channel.version) || channel.version < 1 ||
      !Number.isSafeInteger(channel.published_size) || channel.published_size < 1)
    throw Error('public-channel');
  return Object.freeze({
    reader: 'kolibri', rights: 'review-required', channel_id: channel.id,
    version: channel.version, published_size: channel.published_size
  });
}

module.exports = { kiwixCandidate, kolibriCandidate };
