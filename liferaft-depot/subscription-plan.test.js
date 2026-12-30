'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { subscription } = require('./subscription-plan');

const now = Date.UTC(2026, 2, 1);
const hour = 3600000;
const hash = value => createHash('sha256').update(value).digest('hex');
const kiwix = { provider: 'kiwix', edition: 'fictional_wikipedia_en_all', language: 'en',
  region: 'global', directory: 'https://lb.download.kiwix.org/zim/example/' };
const map = { provider: 'pmtiles', edition: 'fictional-north', language: 'es',
  region: 'fictional-area', directory: 'https://maps.invalid/archives/' };
const policy = { enabled: true, onlineAllowed: true, paused: false, cadenceMs: hour,
  maxBytes: 128, reserveBytes: 30, timeoutMs: 60000, license: 'CC-BY-4.0', termsHash: hash('reviewed terms') };
const env = (time = now) => ({ now: time, online: true, availableBytes: 256 });
const content = revision => Buffer.from('fictional archive ' + revision);
function observation(target = kiwix, revision = 1, time = now) {
  const version = '2026-0' + revision;
  const data = content(revision);
  const name = target.provider === 'kiwix' ? target.edition + '_' + version + '.zim' :
    target.edition + (target.provider === 'pmtiles' ? '.pmtiles' : '');
  const source = target.directory + name;
  const item = { ...target, revision, version, source, download_bytes: data.length, indexBytes: 23,
    media_hash: hash(data), license: policy.license, termsHash: policy.termsHash, privateCopy: true,
    observedAt: time, expiresAt: time + 2 * hour };
  if (target.provider === 'kiwix') {
    item.entry = { links: [{ type: 'application/x-zim', rel: 'http://opds-spec.org/acquisition/open-access',
      href: source, length: String(data.length) }] };
    item.checksum = hash(data) + '  ' + name + '\n';
  }
  return item;
}
function enabled(target = kiwix) {
  const s = subscription(target);
  s.configure(policy, now);
  return s;
}
async function result(s, attempt) {
  const data = content(attempt.item.revision);
  const proof = await s.verify(attempt, [data.subarray(0, 3), data.subarray(3)]);
  return { proof, indexedDigest: hash(data), readbackDigest: hash(data),
    currentTermsHash: policy.termsHash, license: policy.license, privateCopy: true };
}
async function seeded(target = kiwix) {
  const s = enabled(target);
  const { pending } = s.plan(env(), observation(target));
  const state = s.finish(pending, now + 1, await result(s, pending));
  assert.equal(state.state, 'current');
  assert.equal(state.nextCheckAt, now + hour);
  assert.equal(state.guestPublish, false);
  return s;
}

test('explicit enrollment and online permission, offline retry and pause', () => {
  const s = subscription(kiwix);
  assert.equal(s.plan(env(), observation()).state, 'off');
  assert.equal(s.configure({ ...policy, onlineAllowed: false }, now).state, 'online-not-allowed');
  assert.equal(s.configure({ ...policy, paused: true }, now).state, 'paused');
  assert.throws(() => s.configure({ ...policy, enabled: 'yes' }, now));
  assert.throws(() => s.configure({ ...policy, timeoutMs: -1 }, now));
  assert.equal(s.configure(policy, now).state, 'check-due');
  assert.equal(s.plan({ ...env(), online: false }).nextCheckAt, now + 300000);
  assert.equal(s.plan(env(), observation()).state, 'offline');
  assert.equal(s.plan(env(now + 300000)).state, 'check-due');
});

test('actual Kiwix edition and checksum, immutable targeting and exact schedule', async () => {
  const s = await seeded();
  const old = s.snapshot().current;
  assert.ok(Object.isFrozen(old));
  assert.equal(s.plan(env(now + 5), observation()).current, old);
  const replacement = observation(kiwix, 2, now + hour);
  const next = s.plan(env(now + hour), replacement);
  assert.equal(next.current, old);
  assert.equal(next.pending.deadline, now + hour + 60000);
  replacement.source = 'changed';
  assert.notEqual(next.pending.item.source, replacement.source);
  const good = await result(s, next.pending);
  assert.equal(s.finish(next.pending, now + hour + 2, good).current.revision, 2);
  assert.throws(() => s.finish(next.pending, now + hour + 3, good), /attempt/);
});

test('one explicit language, region, provider and edition per subscription', () => {
  for (const change of [{ language: 'fr' }, { region: 'elsewhere' }, { edition: 'other' }, { provider: 'file' }]) {
    assert.equal(enabled().plan(env(), { ...observation(), ...change }).state, 'selection-changed');
  }
  assert.throws(() => subscription({ ...map, directory: 'http://maps.invalid/' }));
  const wrong = observation();
  wrong.checksum = 'a'.repeat(64) + wrong.checksum.slice(64);
  assert.equal(enabled().plan(env(), wrong).state, 'source-changed');
  assert.equal(enabled().plan(env(), { ...observation(), version: 'latest' }).state, 'version-unknown');
});

test('map and selected local file names cannot drift across provider paths', async () => {
  const file = { ...map, provider: 'file', edition: 'practice.pdf' };
  for (const target of [map, file]) {
    const s = await seeded(target);
    const changed = observation(target, 2, now + hour);
    changed.source += '?other';
    assert.equal(s.plan(env(now + hour), changed).state, 'source-changed');
    assert.equal(s.snapshot().current.revision, 1);
  }
});

test('Kolibri public channel size cannot stand in for an exact reviewed package', () => {
  const t = { provider: 'kolibri', edition: 'b'.repeat(32), language: 'es', region: 'global', directory: null };
  const channel = { public: true, id: t.edition, version: 7, published_size: 9000 };
  const state = enabled(t).plan(env(), { ...t, channel });
  assert.equal(state.state, 'channel-metadata-only');
  assert.equal(state.pending, null);
});

test('unknown data, stale observations, budget and index overhead block staging', () => {
  for (const [patch, reason] of [[{ license: null }, 'rights-unknown'], [{ privateCopy: false }, 'rights-unknown'],
    [{ termsHash: '' }, 'rights-unknown'], [{ media_hash: null }, 'digest-unknown'],
    [{ download_bytes: 0 }, 'size-unknown'], [{ indexBytes: null }, 'size-unknown'],
    [{ observedAt: now + 1 }, 'stale'], [{ observedAt: now - hour }, 'stale'],
    [{ expiresAt: now, observedAt: now - 1 }, 'stale'], [{ download_bytes: 129 }, 'over-budget'],
    [{ indexBytes: Number.MAX_SAFE_INTEGER }, 'space']]) {
    assert.equal(enabled(map).plan(env(), { ...observation(map), ...patch }).state, reason);
  }
  const exact = content(1).length + 23 + 30;
  assert.equal(enabled().plan({ ...env(), availableBytes: exact - 1 }, observation()).state, 'space');
  assert.equal(enabled().plan({ ...env(), availableBytes: exact }, observation()).state, 'stage-private');
});

test('failures back off, keep last good and reset after a successful check', async () => {
  const s = await seeded();
  const due = now + hour;
  assert.equal(s.plan(env(due), null).nextCheckAt, due + 300000);
  assert.equal(s.plan(env(due + 300000), null).nextCheckAt, due + 900000);
  assert.equal(s.snapshot().current.revision, 1);
  const recovered = s.plan(env(due + 900000), observation(kiwix, 1, due + 900000));
  assert.equal(recovered.failures, 0);
  assert.equal(recovered.pending, null);
  assert.equal(recovered.nextCheckAt, due + 900000 + hour);
});

test('rights changes require a new decision even during a staging attempt', async () => {
  const s = await seeded();
  const due = now + hour;
  const candidate = observation(kiwix, 2, due);
  const { pending } = s.plan(env(due), candidate);
  const verified = await result(s, pending);
  candidate.termsHash = hash('revised terms');
  assert.equal(s.plan(env(due), candidate).state, 'review-rights');
  assert.equal(s.plan(env(due + 1), candidate).pending, null);
  assert.throws(() => s.finish(pending, due + 2, verified));
  assert.equal(s.snapshot().current.revision, 1);
  s.configure({ ...policy, termsHash: candidate.termsHash }, due + 3);
  assert.equal(s.plan(env(due + 3), candidate).state, 'stage-private');
});

test('corruption, fake proof, index failure, terms withdrawal or timeout cannot displace last good', async () => {
  for (const fault of ['corrupt', 'forged', 'index', 'readback', 'rights', 'timeout']) {
    const s = await seeded(map);
    const due = now + hour;
    const { pending } = s.plan(env(due), observation(map, 2, due));
    let receipt;
    if (fault === 'corrupt') await assert.rejects(s.verify(pending, [content(3)]), /integrity/);
    else receipt = await result(s, pending);
    if (fault === 'forged') receipt.proof = { attempt: pending };
    if (fault === 'index') receipt.indexedDigest = hash('other');
    if (fault === 'readback') receipt.readbackDigest = null;
    if (fault === 'rights') receipt.privateCopy = false;
    const state = s.finish(pending, fault === 'timeout' ? pending.deadline : due + 1, receipt);
    assert.equal(state.current.revision, 1);
    assert.equal(state.pending, null);
    assert.equal(state.guestPublish, false);
  }
});

test('pause, restore, rollback and revision conflicts never authorize stale work', async () => {
  const s = await seeded(map);
  const due = now + hour;
  const { pending } = s.plan(env(due), observation(map, 2, due));
  const receipt = await result(s, pending);
  const saved = JSON.parse(JSON.stringify(s.snapshot()));
  s.configure({ ...policy, paused: true }, due);
  assert.throws(() => s.finish(pending, due, receipt));
  const other = subscription(map, saved);
  assert.equal(other.snapshot().state, 'off');
  assert.equal(other.snapshot().pending, null);
  assert.equal(other.snapshot().current.revision, 1);
  assert.throws(() => subscription(kiwix, saved));
  assert.throws(() => other.configure(policy, now), /clock/);
  other.configure(policy, due);
  const same = observation(map, 1, due);
  same.media_hash = hash('changed');
  assert.equal(other.plan(env(due), same).state, 'edition-conflict');
  const accepted = await seeded();
  const newer = accepted.plan(env(due), observation(kiwix, 2, due)).pending;
  accepted.finish(newer, due + 1, await result(accepted, newer));
  assert.equal(accepted.plan(env(due + hour), observation(kiwix, 1, due + hour)).state, 'rollback');
});

test('staging timeout takes precedence when offline at the deadline', () => {
  for (const [offset, state, failures] of [[-1, 'offline', 0], [0, 'timeout', 1]]) {
    const s = enabled(map);
    const { pending } = s.plan(env(), observation(map));
    const result = s.plan({ ...env(pending.deadline + offset), online: false });
    assert.equal(result.state, state);
    assert.equal(result.pending, null);
    assert.equal(result.failures, failures);
  }
});

test('no blanket license approval, no floating editions and no busy poll while staging', () => {
  const s = enabled(map);
  assert.throws(() => s.configure({ ...policy, license: 'unknown' }, now), /policy/);
  assert.equal(enabled(map).plan(env(), { ...observation(map), license: 'unknown' }).state, 'rights-unknown');
  assert.equal(enabled(map).plan(env(), { ...observation(map), version: 'latest' }).state, 'version-unknown');
  const start = s.plan(env(), observation(map));
  assert.equal(start.nextCheckAt, start.pending.deadline);
  assert.equal(s.plan(env(now + 1)).pending, start.pending);
  assert.equal(s.plan({ ...env(now + 2), online: false }).pending, null);
  assert.throws(() => s.finish(start.pending, now + 3, null), /attempt/);
  assert.equal(s.configure({ ...policy, enabled: false }, now + 4).state, 'off');
});

test('read back private staged bytes through the existing signed Depot transfer session', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const { session, MAX_CHUNK } = require('./transfer');
  const manifest = require('../liferaft-shared/fixtures/examples')['content-manifest.json'].good[0];
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'subscription-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const s = await seeded(map);
  const due = now + hour;
  const { pending, current } = s.plan(env(due), observation(map, 2, due));
  const { media_hash, download_bytes, license, source } = pending.item;
  // The fixture manifest exercises the store boundary only, not package semantics.
  const entry = { manifest, category: 'safety', priority: 0, license, source,
    rights: 'redistributable', download_bytes, installed_bytes: 2100, media_hash,
    storage: 'disk', languages: [map.language], region: map.region };
  const catalogBytes = Buffer.from(JSON.stringify({ schema: 'liferaft.depot-catalog/1', revision: 2,
    created: '2026-12-26', entries: [entry] }));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const opts = { catalogBytes, signature: crypto.sign(null, catalogBytes, privateKey),
    trustedKey: publicKey, minimumRevision: 2, id: manifest.id, availableBytes: 256 };
  assert.throws(() => session(root, { ...opts, approvedIds: [] }), /approval/);
  const store = session(root, { ...opts, approvedIds: [manifest.id] });
  store.append(0, content(2));
  assert.equal((await store.finish()).state, 'verified');
  const file = path.join(root, media_hash + '.lrpack');
  const proof = await s.verify(pending, fs.createReadStream(file, { highWaterMark: MAX_CHUNK }));
  assert.equal(s.snapshot().current, current);
  const readbackDigest = hash(fs.readFileSync(file));
  const final = s.finish(pending, due + 1, { proof, readbackDigest, indexedDigest: media_hash,
    currentTermsHash: policy.termsHash, license, privateCopy: true });
  assert.equal(final.current.revision, 2);
  assert.equal(final.guestPublish, false);
});

test('old proof cannot authorize a new attempt after restart',async()=>{
 const s=await seeded(map), due=now+hour;
 const obs=observation(map,2,due);
 const first=s.plan(env(due),obs).pending;
 const old=await result(s,first);
 const other=subscription(map,JSON.parse(JSON.stringify(s.snapshot())));
 other.configure(policy,due);
 const next=other.plan(env(due),obs).pending;
 assert.ok(next);
 assert.throws(()=>other.finish(first,due,old),/attempt/);
 const state=other.finish(next,due,old);
 assert.equal(state.current.revision,1);
 assert.equal(state.guestPublish,false);
});

test('owner review distinguishes observation time, failed checks and an expired match without planning', async () => {
  const s = await seeded();
  const before = s.snapshot();
  assert.deepEqual(s.review(now + 10), {
    provider: 'kiwix', edition: kiwix.edition, privateVersion: '2026-01', privateObservedAt: now,
    sourceVersion: '2026-01', sourceObservedAt: now, comparison: 'matches',
    state: 'current', nextCheckAt: now + hour, stageDeadline: null,
  });
  assert.equal(s.review(now + hour).comparison, 'due');
  assert.equal(s.review(now + hour).sourceVersion, null);
  assert.throws(() => s.review(now), /clock/);
  assert.deepEqual(s.snapshot(), before);
  s.plan(env(now + hour), null);
  const failed = s.review(now + hour + 1);
  assert.equal(failed.comparison, 'check-failed');
  assert.equal(failed.privateVersion, '2026-01');
  assert.equal(failed.privateObservedAt, now);
  assert.equal(failed.sourceObservedAt, null);
  assert.equal(failed.nextCheckAt, now + hour + 300000);
  const restored = subscription(kiwix, s.snapshot()).review(now + 2 * hour);
  assert.equal(restored.comparison, 'unknown');
  assert.equal(restored.privateVersion, '2026-01');
  assert.equal(restored.nextCheckAt, null);
});

test('owner review separates first candidate, newer revision and retained private copy', async () => {
  const first = enabled();
  first.plan(env(), observation());
  assert.equal(first.review(now).comparison, 'first-candidate');
  assert.equal(first.review(now).privateVersion, null);
  const s = await seeded();
  const time = now + hour;
  const { pending } = s.plan(env(time), observation(kiwix, 2, time));
  const review = s.review(time);
  assert.equal(review.comparison, 'newer-revision');
  assert.equal(review.privateVersion, '2026-01');
  assert.equal(review.sourceVersion, '2026-02');
  assert.equal(review.sourceObservedAt, time);
  assert.equal(review.nextCheckAt, null);
  assert.equal(review.stageDeadline, pending.deadline);
  assert.ok(Object.isFrozen(review));
  assert.doesNotMatch(JSON.stringify(review), /https|hash|directory|terms|region/i);
  assert.equal(s.review(pending.deadline).comparison, 'unknown');
  assert.equal(s.review(pending.deadline).sourceVersion, null);
  s.finish(pending, time + 1, null);
  assert.equal(s.review(time + 1).comparison, 'unknown');
  assert.equal(s.review(time + 1).state, 'verification-failed');
  assert.equal(s.review(time + 1).privateVersion, '2026-01');
});
