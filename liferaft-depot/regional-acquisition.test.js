'use strict';

// Test-only handoff. The signed Depot catalog has no alert or jurisdiction
// authority contract. The separate local trust table below stands in for
// reviewed coverage and validity evidence. It is not a proposed wire schema.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { readCatalog } = require('./catalog');
const { normalize } = require('./provider-registry');
const { acquisition } = require('./owner-acquisition');
const { MAX_CHUNK } = require('./transfer');
const manifest = require('../liferaft-shared/fixtures/examples')['content-manifest.json'].good[0];
const sha = input => crypto.createHash('sha256').update(input).digest('hex');
const owner = Object.freeze({});
const start = Date.UTC(2026, 0, 1);
const limit = 2 * MAX_CHUNK;
const key = q => JSON.stringify([q.country, q.admin, q.area, q.scope]);

// Coarse fictional selections only. No postal strings, coordinates or addresses.
const ny = { country: 'US', admin: 'NY', area: 'example-nyc', scope: 'municipal' };
const va = { country: 'US', admin: 'VA', area: 'example-arlington', scope: 'county' };
const eu = { country: 'DE', admin: 'XX', area: 'example-district', scope: 'district' };
const areas = [ny, va, eu];
const issuers = areas.map((q, i) => ({ ...crypto.generateKeyPairSync('ed25519'),
  id: 'fixture-' + i, region: 'region-' + i, language: i === 2 ? 'de' : 'en', area: key(q) }));

function example(index, revision = 1, changes = {}) {
  const issuer = issuers[index];
  const bytes = Buffer.alloc(MAX_CHUNK + 9, index * 10 + revision);
  const row = { provider: 'protomaps', edition: 'sample-' + index, title: 'Example district',
    subject: 'Maps', languages: [issuer.language], region: issuer.region,
    version: String(revision), sha256: sha(bytes), bytes: bytes.length, license: 'ODbL-1.0' };
  const entry = { manifest: { ...manifest, version: revision + '.0.0' },
    category: 'maps', priority: 0, storage: 'disk', license: row.license, rights: 'redistributable',
    source: issuer.id, region: issuer.region, languages: row.languages,
    download_bytes: bytes.length, installed_bytes: 2100, media_hash: sha(bytes), ...changes };
  const catalogBytes = Buffer.from(JSON.stringify({ schema: 'liferaft.depot-catalog/1',
    revision, created: '2026-01-01', entries: [entry] }));
  const signature = crypto.sign(null, catalogBytes, issuer.privateKey);
  // Held by the independent fictional review authority, never read from a listing.
  const evidence = Object.freeze({ area: issuer.area, authority: issuer.id, revision,
    catalog: sha(catalogBytes), card: sha(JSON.stringify(normalize(row))),
    terms: sha('fixture terms'), from: start, until: start + revision * 60000 });
  return { evidence, release: { catalogBytes, signature, row }, bytes };
}

function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'area-plan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const last = new Map();
  const reads = [];
  let selected, decision, approved, pending, now = start, generation = 0;
  const state = () => {
    const kept = last.get(selected.area);
    return { revision: kept?.revision ?? null, until: kept?.until ?? null,
      status: !kept ? 'none' : now >= kept.until ? 'expired' : 'private-reference' };
  };
  function reset() {
    pending?.abort();
    pending = approved = decision = null;
    generation++;
  }
  function choose(actor, query) {
    assert.equal(actor, owner);
    assert.deepEqual(Object.keys(query).sort(), ['admin', 'area', 'country', 'scope']);
    assert.ok(Object.values(query).every(v => typeof v === 'string' && v.length <= 40));
    const match = issuers.find(x => x.area === key(query));
    assert.ok(match, 'unknown jurisdiction');
    reset();
    selected = match;
  }
  function review(evidence) {
    reset();
    decision = Object.freeze(evidence);
  }
  function approve(actor, evidence) {
    assert.equal(actor, owner);
    assert.equal(evidence, decision);
    approved = evidence;
  }
  function plan(actor, release, source) {
    assert.equal(actor, owner);
    const authority = selected, area = authority.area, binding = decision, epoch = generation;
    const held = reason => ({ reason, retained: state() });
    if (!binding || binding.area !== area || binding.authority !== authority.id)
      return held('authority-review');
    if (!Buffer.isBuffer(release.catalogBytes) || release.catalogBytes.length > 65536)
      return held('catalog-limit');
    let catalog, card;
    try {
      catalog = readCatalog(release.catalogBytes, release.signature, authority.publicKey, { minimumRevision: 1 });
      card = normalize(release.row);
    } catch { return held('invalid-source'); }
    if (catalog.entries.length !== 1 || binding.catalog !== sha(release.catalogBytes) ||
        binding.revision !== catalog.revision || binding.card !== sha(JSON.stringify(card)))
      return held('release-changed');
    const [entry] = catalog.entries;
    if (entry.source !== authority.id || entry.region !== authority.region ||
        card.region !== authority.region || !card.languages.includes(authority.language) ||
        !entry.languages.includes(authority.language)) return held('outside-area');
    if (entry.category !== 'maps' || card.provider !== 'protomaps') return held('metadata-only');
    if (entry.rights !== 'redistributable' || entry.license !== 'ODbL-1.0' ||
        entry.license !== card.declaredLicense || !/^[a-f0-9]{64}$/.test(binding.terms))
      return held('rights-review');
    if (!Number.isSafeInteger(binding.from) || !Number.isSafeInteger(binding.until) ||
        binding.from > now || now >= binding.until) return held('expired-or-unknown');
    if (!card.bytes || card.bytes > limit || card.bytes !== entry.download_bytes ||
        card.sha256 !== entry.media_hash) return held('size-or-digest');
    if (last.get(area)?.revision >= catalog.revision) return held('not-newer');
    if (approved !== binding) return held('owner-review');
    if (pending) return held('busy');
    const controller = new AbortController();
    const authorized = () => epoch === generation && decision === binding && approved === binding &&
      selected === authority && pending === controller && now < binding.until;
    const job = acquisition({ root, ...release, trustedKey: authority.publicKey,
      minimumRevision: binding.revision, grant: actor, revoked: controller.signal,
      clock: () => now, availableBytes: () => 4 * limit,
      review: { id: entry.manifest.id, privateCopy: true, language: authority.language,
        catalog: binding.catalog, card: binding.card, termsHash: binding.terms,
        maxBytes: limit, reserveBytes: 8192, expiresAt: binding.until },
      authorize: (who, scope, action) => who === owner && authorized() && action !== 'discard' &&
        scope.region === authority.region && scope.catalog === binding.catalog &&
        scope.card === binding.card && scope.termsHash === binding.terms,
      readRange: (scope, offset, length, signal) => {
        reads.push({ digest: scope.digest, offset, length });
        return source(offset, length, signal);
      } });
    pending = controller;
    return { reason: 'owner-selected', run: async () => {
      try {
        const result = await job.run();
        assert.equal(result.state, 'verified-private');
        assert.ok(authorized());
        last.set(area, binding);
        return state();
      } finally {
        if (pending === controller) {
          pending = null;
          approved = null;
        }
      }
    } };
  }
  return { choose, review, approve, plan, state, root, reads,
    advance(time) { assert.ok(Number.isSafeInteger(time) && time >= now); now = time; } };
}

const local = bytes => (offset, length) => ({ offset, data: bytes.subarray(offset, offset + length) });
function allow(h, resource) {
  h.review(resource.evidence);
  h.approve(owner, resource.evidence);
}

test('only exact owner-selected coarse jurisdiction and scope can reach review', t => {
  const h = harness(t);
  const a = example(0);
  assert.throws(() => h.choose({}, ny));
  for (const q of [{ ...ny, scope: va.scope }, { ...va, admin: 'NY' }, { ...ny, country: 'DE' },
    { ...ny, address: null }, { ...eu, coordinates: null }, { ...ny, area: 'Example district' }])
    assert.throws(() => h.choose(owner, q));
  h.choose(owner, ny);
  assert.equal(h.plan(owner, a.release).reason, 'authority-review');
  h.review(a.evidence);
  assert.equal(h.plan(owner, a.release).reason, 'owner-review');
  assert.throws(() => h.approve({}, a.evidence));
  assert.throws(() => h.plan({}, a.release));
  assert.deepEqual(h.reads, []);
});

test('independent signing authority, area, package and card identities must all agree', t => {
  const h = harness(t);
  const a = example(0), b = example(1);
  h.choose(owner, ny);
  allow(h, b);
  assert.equal(h.plan(owner, b.release).reason, 'authority-review');
  allow(h, a);
  assert.equal(h.plan(owner, b.release).reason, 'invalid-source');
  assert.equal(h.plan(owner, { ...a.release, row: b.release.row }).reason, 'release-changed');
  for (const change of [{ source: issuers[1].id }, { region: issuers[1].region }]) {
    const mismatch = example(0, 1, change);
    allow(h, mismatch);
    assert.equal(h.plan(owner, mismatch.release).reason, 'outside-area');
  }
  assert.deepEqual(h.reads, []);
});

test('unknown rights, non-map resources and incomplete integrity evidence stay metadata only', t => {
  const h = harness(t);
  h.choose(owner, ny);
  for (const [patch, reason] of [[{ rights: 'review-required' }, 'rights-review'],
    [{ license: 'unknown' }, 'rights-review'], [{ category: 'safety' }, 'metadata-only'],
    [{ media_hash: sha('other') }, 'size-or-digest'], [{ download_bytes: limit + 1 }, 'size-or-digest']]) {
    const a = example(0, 1, patch);
    allow(h, a);
    assert.equal(h.plan(owner, a.release).reason, reason);
  }
  assert.equal(h.plan(owner, { catalogBytes: Buffer.alloc(65537) }).reason, 'catalog-limit');
  assert.deepEqual(h.reads, []);
});

test('US and European selections sharing a label and package ID retain independent private references', async t => {
  const h = harness(t);
  for (const [i, q] of areas.entries()) {
    h.choose(owner, q);
    assert.equal(h.state().status, 'none');
    const a = example(i, i + 1);
    allow(h, a);
    const job = h.plan(owner, a.release, local(a.bytes));
    assert.equal(h.plan(owner, a.release).reason, 'busy');
    assert.equal((await job.run()).revision, i + 1);
    assert.equal(h.plan(owner, a.release).reason, 'not-newer');
  }
  for (const [i, q] of areas.entries()) {
    h.choose(owner, q);
    assert.equal(h.state().revision, i + 1);
  }
  assert.equal(h.reads.length, 6);
  assert.ok(h.reads.every(r => r.length <= MAX_CHUNK));
});

test('changing area and switching back cannot revive an in-flight request', async t => {
  const h = harness(t);
  const a = example(0);
  h.choose(owner, ny);
  allow(h, a);
  const job = h.plan(owner, a.release, (offset, length, signal) => {
    h.choose(owner, va);
    h.choose(owner, ny);
    assert.ok(signal.aborted);
    return local(a.bytes)(offset, length);
  });
  await assert.rejects(job.run(), /revoked/);
  assert.equal(h.state().status, 'none');
  assert.equal(h.plan(owner, a.release).reason, 'authority-review');
  assert.deepEqual(fs.readdirSync(h.root), []);
});

test('expiry is sticky across failed updates and same revision cannot extend validity', async t => {
  const h = harness(t);
  const a = example(0), b = example(0, 2);
  h.choose(owner, ny);
  allow(h, a);
  await h.plan(owner, a.release, local(a.bytes)).run();
  h.advance(a.evidence.until);
  assert.equal(h.state().status, 'expired');
  assert.throws(() => h.advance(start));
  assert.equal(h.plan(owner, a.release).reason, 'expired-or-unknown');
  const relabeled = { ...a, evidence: { ...a.evidence, until: b.evidence.until } };
  allow(h, relabeled);
  assert.equal(h.plan(owner, a.release).reason, 'not-newer');
  allow(h, b);
  const broken = h.plan(owner, b.release, local(Buffer.alloc(b.bytes.length)));
  await assert.rejects(broken.run(), /integrity/);
  assert.deepEqual(h.state(), { status: 'expired', revision: 1, until: a.evidence.until });
  assert.deepEqual(fs.readFileSync(path.join(h.root, sha(a.bytes) + '.lrpack')), a.bytes);
  assert.equal(h.plan(owner, b.release).reason, 'owner-review');
});

test('expiry at the exact range boundary blocks promotion and retains original validity', async t => {
  const h = harness(t);
  const a = example(0), b = example(0, 2);
  h.choose(owner, ny);
  allow(h, a);
  await h.plan(owner, a.release, local(a.bytes)).run();
  allow(h, b);
  const job = h.plan(owner, b.release, (offset, length) => {
    if (offset) h.advance(b.evidence.until);
    return local(b.bytes)(offset, length);
  });
  await assert.rejects(job.run(), /revoked|expired/);
  assert.deepEqual(h.state(), { status: 'expired', revision: 1, until: a.evidence.until });
  assert.equal(fs.existsSync(path.join(h.root, sha(b.bytes) + '.lrpack')), false);
  assert.equal(h.plan(owner, b.release).reason, 'expired-or-unknown');
});

test('changed authority terms invalidate a pending decision without inheriting owner approval', async t => {
  const h = harness(t);
  const a = example(2);
  h.choose(owner, eu);
  allow(h, a);
  const pending = h.plan(owner, a.release, local(a.bytes));
  h.review({ ...a.evidence, terms: sha('different fixture terms') });
  await assert.rejects(pending.run(), /revoked/);
  assert.equal(h.plan(owner, a.release).reason, 'owner-review');
  assert.deepEqual(h.reads, []);
  for (const change of [{ until: null }, { from: start + 1 }, { until: start }]) {
    allow(h, { ...a, evidence: { ...a.evidence, ...change } });
    assert.equal(h.plan(owner, a.release).reason, 'expired-or-unknown');
  }
  assert.equal(h.state().status, 'none');
});
