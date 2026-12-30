'use strict';

// Private metadata projection only. No source fetch, authority verification,
// local file access, activation or guest publication. The owner host supplies
// a previously selected plan scope; provider geometry never selects that scope.
const LIMIT_BYTES = 256 * 1024;
const LIMIT_ROWS = 64;
const freeze = Object.freeze;
const schema = 'liferaft.regional-pack/1';
const kinds = ['preparedness-reference', 'public-service-directory', 'shelter-directory', 'current-observation'];
const formats = ['pdf', 'html', 'txt', 'json', 'csv', 'geojson'];
function demand(ok) { if (!ok) throw Error('regional-metadata'); }
function exact(value, keys) {
  demand(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)));
}
const positive = n => Number.isSafeInteger(n) && n > 0;
const stamp = n => positive(n) && n <= 8640000000000000;
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
function token(s, max = 80) {
  demand(typeof s === 'string' && s.length <= max && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s));
  return s;
}
function label(s) {
  demand(typeof s === 'string' && s.length <= 120 && s.trim() === s && s.length &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(s));
  return s;
}
function jurisdiction(j) {
  exact(j, ['country', 'scheme', 'code']);
  demand(typeof j.country === 'string' && /^[A-Z]{2}$/.test(j.country));
  return freeze({ country: j.country, scheme: token(j.scheme, 32), code: token(j.code) });
}
const sameJurisdiction = (a, b) => a.country === b.country && a.scheme === b.scheme && a.code === b.code;
function scope(p) {
  exact(p, ['id', 'revision', 'jurisdiction']);
  demand(typeof p.id === 'string' && /^[a-f0-9]{32}$/.test(p.id) && positive(p.revision));
  return freeze({ id: p.id, revision: p.revision, jurisdiction: jurisdiction(p.jurisdiction) });
}
function url(s) {
  demand(typeof s === 'string' && s.length <= 300 && /^https:\/\//.test(s) &&
    !/[\x00-\x20\x7f\\?#]/.test(s));
  let u;
  try { u = new URL(s); } catch { throw Error('regional-metadata'); }
  demand(u.href === s && !u.username && !u.password && !u.port &&
    /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(u.hostname) && u.hostname.includes('.') &&
    /[a-z]/.test(u.hostname.split('.').at(-1)) && !u.hostname.split('.').some(x => !x) &&
    !/\.(?:local|localhost|internal|test|invalid|example|arpa|alt)$/.test(u.hostname));
  return s;
}
function coverage(c, j) {
  exact(c, ['kind', 'jurisdiction', 'bbox']);
  demand(c.kind === 'jurisdiction' || c.kind === 'bbox');
  const area = jurisdiction(c.jurisdiction);
  demand(sameJurisdiction(area, j));
  let box = null;
  if (c.kind === 'bbox') {
    demand(Array.isArray(c.bbox) && c.bbox.length === 4 && c.bbox.every(Number.isFinite));
    const [w, s, e, n] = c.bbox;
    // Reject ambiguous wrapped boxes and unsupported pole bounds. A provider
    // adapter must split antimeridian coverage explicitly before projection.
    demand(w >= -180 && e <= 180 && w < e && s >= -85 && n <= 85 && s < n);
    box = freeze([w, s, e, n]);
  } else demand(c.bbox === null);
  return freeze({ kind: c.kind, jurisdiction: area, bbox: box });
}
function source(s, j) {
  exact(s, ['authority', 'dataset', 'jurisdiction', 'url', 'edition']);
  const area = jurisdiction(s.jurisdiction);
  demand(sameJurisdiction(area, j));
  return freeze({ authority: token(s.authority), dataset: token(s.dataset), jurisdiction: area,
    url: url(s.url), edition: token(s.edition) });
}
function record(r, j) {
  exact(r, ['id', 'title', 'kind', 'format', 'language', 'source', 'coverage', 'license',
    'termsUrl', 'bytes', 'sha256', 'publishedAt', 'fetchedAt', 'observedAt', 'expiresAt', 'reportedStatus']);
  demand(kinds.includes(r.kind) && formats.includes(r.format));
  demand(r.language === null || (typeof r.language === 'string' && r.language.length <= 35 &&
    /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(r.language)));
  demand(r.license === null || typeof r.license === 'string');
  demand(r.bytes === null || positive(r.bytes));
  demand(r.sha256 === null || digest(r.sha256));
  demand(stamp(r.fetchedAt) && (r.publishedAt === null || (stamp(r.publishedAt) && r.publishedAt <= r.fetchedAt)));
  const dynamic = r.kind === 'current-observation';
  if (dynamic) {
    demand(stamp(r.observedAt) && r.observedAt <= r.fetchedAt &&
      stamp(r.expiresAt) && r.expiresAt > r.observedAt &&
      ['unknown', 'source-reported-open', 'source-reported-closed'].includes(r.reportedStatus));
  } else demand(r.observedAt === null && r.expiresAt === null && r.reportedStatus === null);
  return freeze({ id: token(r.id), title: label(r.title), kind: r.kind, format: r.format,
    language: r.language === null ? null : r.language.toLowerCase(),
    source: source(r.source, j), coverage: coverage(r.coverage, j),
    declaredLicense: r.license === null ? null : label(r.license),
    termsUrl: r.termsUrl === null ? null : url(r.termsUrl),
    bytes: r.bytes, sha256: r.sha256, publishedAt: r.publishedAt,
    fetchedAt: r.fetchedAt, observedAt: r.observedAt, expiresAt: r.expiresAt,
    reportedStatus: r.reportedStatus, rights: 'review-required', sourceVerified: false,
    digestVerified: false, canDownload: false, canPublish: false });
}
// The only input entry point accepts bytes, before parsing. This intentionally
// does not accept an arbitrary executable object or a raw provider feed.
function review(bytes, selected, context) {
  demand(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= LIMIT_BYTES);
  demand(!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf));
  const target = scope(selected);
  exact(context, ['online', 'now', 'maxObservationAgeMs']);
  demand(typeof context.online === 'boolean' && (context.now === null || stamp(context.now)) &&
    positive(context.maxObservationAgeMs) && context.maxObservationAgeMs <= 86400000);
  let input;
  try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('regional-metadata'); }
  // Canonical JSON eliminates duplicate object keys and ambiguous encoding.
  demand(Buffer.from(JSON.stringify(input) + '\n').equals(bytes));
  exact(input, ['schema', 'plan', 'records']);
  demand(input.schema === schema && Array.isArray(input.records) && input.records.length <= LIMIT_ROWS);
  const plan = scope(input.plan);
  demand(plan.id === target.id && plan.revision === target.revision &&
    sameJurisdiction(plan.jurisdiction, target.jurisdiction));
  const seen = new Set();
  const cards = input.records.map(r => {
    const card = record(r, target.jurisdiction);
    const key = JSON.stringify([card.source.authority, card.source.dataset, card.id, card.language]);
    demand(!seen.has(key)); seen.add(key);
    const now = context.now;
    let freshness = 'dated-reference';
    if (card.kind === 'current-observation') {
      if (now === null || now < card.fetchedAt) freshness = 'clock-unknown';
      else if (!context.online) freshness = 'offline-last-known';
      else if (now >= card.expiresAt || now - card.observedAt >= context.maxObservationAgeMs) freshness = 'expired-last-known';
      else freshness = 'unverified-recent-report';
    }
    // Even recent metadata is not a verified live status. The future trusted
    // adapter must authenticate the issuer, observation, rights and clock.
    return freeze({ ...card, freshness, currentStatus: null });
  });
  return freeze({ schema, plan, cards: freeze(cards), privateOnly: true, canPublish: false });
}
module.exports = { review, LIMIT_BYTES, LIMIT_ROWS };
