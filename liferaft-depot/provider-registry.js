'use strict';

// Private discovery cards only. No URLs are followed or passed to the wizard.
const { kiwixCandidate, kolibriCandidate } = require('./discovery');
const freeze = Object.freeze;
const schema = 'liferaft.provider-card/1';

function capability(name, formats, requirement) {
  return freeze({ name, formats: freeze(formats), requirement });
}

const providers = freeze({
  kiwix: capability('Kiwix', ['zim'], 'zim-reader'),
  kolibri: capability('Kolibri', ['channel'], 'separate-kolibri'),
  protomaps: capability('Protomaps', ['pmtiles'], 'check-tile-type-and-style'),
  geofabrik: capability('Geofabrik', ['osm.pbf'], 'convert-before-viewing'),
  gutenberg: capability('Project Gutenberg', ['txt', 'epub'], 'review-edition-and-jurisdiction'),
  wikisource: capability('Wikisource', ['epub', 'pdf'], 'review-revision-and-contributors'),
  openstax: capability('OpenStax', ['pdf'], 'review-edition-and-attribution'),
  phet: capability('PhET', ['html'], 'separate-runtime-review')
});

function requireField(ok, field) {
  if (!ok) throw Error(field);
}

function shape(obj, fields) {
  requireField(obj && Object.getPrototypeOf(obj) === Object.prototype &&
    Object.keys(obj).every(k => fields.includes(k)), 'fields');
}

function label(s) {
  requireField(typeof s === 'string' && s.length <= 120 && s.trim() && s.trim() === s &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(s), 'label');
  return s;
}

function language(value) {
  requireField(typeof value === 'string' && value.length <= 35 &&
    /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(value), 'language');
  return value.toLowerCase();
}

function known(id) {
  requireField(typeof id === 'string' && Object.hasOwn(providers, id), 'provider');
  return providers[id];
}

function zim(row) {
  requireField(Array.isArray(row.links) && row.links.length === 1, 'link');
  const [link] = row.links;
  shape(link, ['href', 'type', 'rel', 'length']);
  requireField(link.type === 'application/x-zim' &&
    link.rel === 'http://opds-spec.org/acquisition/open-access' &&
    typeof link.href === 'string' && link.href.length <= 300, 'link');
  const match = /^https:\/\/lb\.download\.kiwix\.org\/zim\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9][a-zA-Z0-9._-]*)_([0-9]{4}-(?:0[1-9]|1[0-2]))([a-z]?)\.zim$/.exec(link.href);
  requireField(match && link.href.split('/').pop().length <= 200, 'edition');
  if (link.length != null) requireField(typeof link.length === 'string' &&
    /^[1-9][0-9]{0,15}$/.test(link.length) && Number.isSafeInteger(Number(link.length)), 'length');
  const verifiedLink = row.checksum == null ? null :
    kiwixCandidate({ links: row.links }, row.checksum);
  return { edition: match[1] + '/' + match[2], version: match[3] + match[4],
    date: match[3], bytes: link.length == null ? null : Number(link.length),
    sha256: verifiedLink?.media_hash ?? null, channelBytes: null };
}

function details(row) {
  const common = ['provider', 'title', 'subject', 'languages', 'region', 'format', 'license'];
  if (row.provider === 'kiwix') {
    shape(row, [...common, 'links', 'checksum']);
    return zim(row);
  }
  if (row.provider === 'kolibri') {
    shape(row, [...common, 'id', 'public', 'version', 'published_size']);
    const { id, public: visible, version, published_size } = row;
    const channel = kolibriCandidate({ id, public: visible, version, published_size });
    return { edition: channel.channel_id, version: String(channel.version),
      channelBytes: channel.published_size, bytes: null, sha256: null, date: null };
  }
  shape(row, [...common, 'edition', 'version', 'bytes', 'sha256']);
  const { edition, version = null, bytes = null, sha256 = null } = row;
  requireField(bytes === null || (Number.isSafeInteger(bytes) && bytes > 0), 'bytes');
  requireField(sha256 === null || (typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256)), 'sha256');
  return { edition: label(edition), version: version === null ? null : label(version),
    bytes, sha256, channelBytes: null, date: null };
}

// Input is a JSON projection, never a raw provider response or executable object.
function normalize(row) {
  const capability = known(row?.provider);
  const format = row.format ?? (capability.formats.length === 1 ? capability.formats[0] : null);
  requireField(capability.formats.includes(format), 'format');
  const tags = row.languages ?? [];
  requireField(Array.isArray(tags) && tags.length <= 32, 'languages');
  const languages = freeze([...new Set(tags.map(language))].sort());
  const item = details(row);
  return freeze({ schema, provider: row.provider, title: label(row.title), subject: label(row.subject),
    languages, region: row.region == null ? null : label(row.region), format, ...item,
    declaredLicense: row.license == null ? null : label(row.license),
    requirement: capability.requirement, trust: item.sha256 ? 'declared-digest' : 'metadata-only',
    rights: 'review-required', digestVerified: false, canUpdate: false, canPublish: false });
}

// No implicit selection. Preserve the caller's ordering and distinct editions.
function browse(rows, selection) {
  shape(selection, ['providers', 'language', 'region', 'subject']);
  const ids = selection.providers;
  requireField(Array.isArray(ids) && ids.length <= Object.keys(providers).length, 'providers');
  ids.forEach(known);
  const lang = selection.language == null ? null : language(selection.language);
  const region = selection.region == null ? null : label(selection.region);
  const subject = selection.subject == null ? null : label(selection.subject);
  requireField(Array.isArray(rows) && rows.length <= 1000, 'rows');
  const cards = [];
  for (const row of rows) {
    if (!ids.includes(row?.provider)) continue;
    const card = normalize(row);
    if (lang && !card.languages.includes(lang)) continue;
    if (region && card.region !== region) continue;
    if (subject && card.subject !== subject) continue;
    cards.push(card);
  }
  return freeze(cards);
}

module.exports = { providers, normalize, browse };
