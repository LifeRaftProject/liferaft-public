'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { review, LIMIT_BYTES, LIMIT_ROWS } = require('./regional-pack');
const now = Date.UTC(2026, 5, 1);
const ny = { country: 'US', scheme: 'example-city', code: 'NYC' };
const va = { country: 'US', scheme: 'example-county', code: 'ARLINGTON' };
const one = { id: '1'.repeat(32), revision: 1, jurisdiction: ny };
const two = { id: '2'.repeat(32), revision: 1, jurisdiction: va };
const context = { online: true, now, maxObservationAgeMs: 60000 };
const bytes = value => Buffer.from(JSON.stringify(value) + '\n');
const row = (jurisdiction = ny) => ({
  id: 'fixture', title: 'Fictional public resource', kind: 'shelter-directory',
  format: 'json', language: 'EN', source: { authority: 'example-authority',
    dataset: 'example-dataset', jurisdiction, url: 'https://authority.example.org/public/directory',
    edition: 'example-edition' },
  coverage: { kind: 'bbox', jurisdiction, bbox: [-10, 10, -9, 11] },
  license: null, termsUrl: null, bytes: null, sha256: null,
  publishedAt: now - 10000, fetchedAt: now - 1000,
  observedAt: null, expiresAt: null, reportedStatus: null
});
const pack = (plan = one, records = [row(plan.jurisdiction)]) =>
  ({ schema: 'liferaft.regional-pack/1', plan, records });
const observe = () => ({ ...row(), kind: 'current-observation', observedAt: now - 5000,
  expiresAt: now + 5000, reportedStatus: 'source-reported-open' });
const go = (records, plan = one, ctx = context) => review(bytes(pack(plan, records)), plan, ctx);
test('exact plan identity and jurisdiction isolate even identical synthetic coverage', () => {
  const a = pack(one);
  const b = pack(two);
  assert.deepEqual(a.records[0].coverage.bbox, b.records[0].coverage.bbox);
  assert.equal(review(bytes(a), one, context).cards.length, 1);
  assert.equal(review(bytes(b), two, context).cards.length, 1);
  assert.throws(() => review(bytes(a), two, context), /regional-metadata/);
  assert.throws(() => review(bytes(b), one, context), /regional-metadata/);
  assert.throws(() => go([row(va)]), /regional-metadata/);
  assert.throws(() => review(bytes(a), { ...one, revision: 2 }, context), /regional-metadata/);
  assert.throws(() => review(bytes(a), { ...one, id: '3'.repeat(32) }, context), /regional-metadata/);
});
test('rename changes only host label; no mutable name or geometry inference in scope', () => {
  const old = { name: 'first display name', scope: one };
  const renamed = { ...old, name: 'new display name' };
  assert.deepEqual(review(bytes(pack()), old.scope, context),
    review(bytes(pack()), renamed.scope, context));
  assert.throws(() => review(bytes(pack()), { ...one, name: renamed.name }, context));
});
test('directory is dated reference, never treated as an open shelter', () => {
  const c = go([row()]).cards[0];
  assert.equal(c.freshness, 'dated-reference');
  assert.equal(c.reportedStatus, null);
  assert.equal(c.currentStatus, null);
  assert.throws(() => go([{ ...row(), reportedStatus: 'source-reported-open' }]));
});
test('observation always unverified; offline, expired, stale and unknown clocks separate', () => {
  const r = observe();
  for (const [ctx, expected] of [
    [context, 'unverified-recent-report'],
    [{ ...context, online: false }, 'offline-last-known'],
    [{ ...context, now: r.expiresAt }, 'expired-last-known'],
    [{ ...context, maxObservationAgeMs: 5000 }, 'expired-last-known'],
    [{ ...context, now: null }, 'clock-unknown'],
    [{ ...context, now: now - 2000 }, 'clock-unknown']
  ]) {
    const c = go([r], one, ctx).cards[0];
    assert.equal(c.freshness, expected);
    assert.equal(c.currentStatus, null);
    assert.equal(c.reportedStatus, r.reportedStatus);
    assert.equal(c.sourceVerified, false);
  }
  for (const change of [{ expiresAt: null }, { observedAt: now + 1 },
    { expiresAt: r.observedAt }, { reportedStatus: 'open' }])
    assert.throws(() => go([{ ...r, ...change }]));
});
test('source identity, coverage and bounds fail closed without geographic guessing', () => {
  const r = row();
  for (const coverage of [{ ...r.coverage, kind: 'unknown' },
    { ...r.coverage, bbox: [170, 1, -170, 2] },
    { ...r.coverage, bbox: [-1, 84, 1, 86] },
    { ...r.coverage, bbox: [-1, 1, -1, 2] },
    { ...r.coverage, jurisdiction: va }])
    assert.throws(() => go([{ ...r, coverage }]));
  assert.throws(() => go([{ ...r, source: { ...r.source, jurisdiction: va } }]));
  assert.equal(go([{ ...r, coverage: { kind: 'jurisdiction', jurisdiction: ny, bbox: null } }]).cards[0].coverage.bbox, null);
});
test('declared rights, checksums and identifiers never confer approval or share', () => {
  const r = { ...row(), license: 'CC0-1.0', sha256: 'a'.repeat(64), bytes: 20 };
  const result = go([r]); const c = result.cards[0];
  assert.equal(c.declaredLicense, 'CC0-1.0');
  assert.equal(c.rights, 'review-required');
  assert.equal(c.digestVerified || c.sourceVerified || c.canDownload || c.canPublish || result.canPublish, false);
  assert.equal(result.privateOnly, true);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(c.coverage.bbox));
  assert.equal(go([row()]).cards[0].declaredLicense, null);
  for (const change of [{ rights: 'approved' }, { canPublish: true }, { sha256: 'x' },
    { bytes: -1 }, { id: '../x' }, { title: 'x\u202ey' }])
    assert.throws(() => go([{ ...r, ...change }]));
});
test('strict bounded canonical bytes, row limit and duplicate identity', () => {
  assert.throws(() => review(Buffer.alloc(LIMIT_BYTES + 1), one, context));
  assert.throws(() => review(Buffer.from([0xc0, 0x80]), one, context));
  assert.throws(() => review(Buffer.concat([Buffer.from([239,187,191]), bytes(pack())]), one, context));
  const dup = bytes(pack()).toString().replace('"schema":', '"schema":"wrong","schema":');
  assert.throws(() => review(Buffer.from(dup), one, context));
  assert.throws(() => go(Array.from({ length: LIMIT_ROWS + 1 }, (_, i) => ({ ...row(), id: 'r' + i }))));
  assert.equal(go(Array.from({ length: LIMIT_ROWS }, (_, i) => ({ ...row(), id: 'r' + i }))).cards.length, LIMIT_ROWS);
  assert.throws(() => go([row(), row()]));
  assert.throws(() => go([row(), { ...row(), language: 'en' }]));
});
test('metadata links are canonical HTTPS not routes or credentials; no authority inference', () => {
  const r = row();
  for (const url of ['http://authority.example.org/', 'https://user@authority.example.org/',
    'https://authority.example.org/?q=private', 'https://authority.example.org/#part',
    'https://127.0.0.1/', 'https://hub.local/', 'https://authority.example.org:8443/',
    'https://authority.example.org/a/../b'])
    assert.throws(() => go([{ ...r, source: { ...r.source, url } }]));
  assert.equal(go([r]).cards[0].sourceVerified, false);
});
