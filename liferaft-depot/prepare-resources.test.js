'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { list, ownerPreparation } = require('./prepare-resources');

const digest = data => createHash('sha256').update(data).digest('hex');
const tags = { title: 'Example', subject: 'Science', languages: ['es'], region: 'example' };
const target = { provider: 'kiwix', edition: 'fictional_es', language: 'es', region: 'example',
  directory: 'https://lb.download.kiwix.org/zim/example/' };
const now = Date.UTC(2026, 4, 4);
const hour = 3600000;
const policy = { enabled: true, onlineAllowed: true, paused: false, cadenceMs: hour,
  maxBytes: 500, reserveBytes: 200, timeoutMs: 30000, license: 'CC-BY-SA-4.0', termsHash: digest('terms') };
const env = time => ({ now: time, availableBytes: 1000, online: true });
const payload = n => Buffer.from('fictional-' + n);
function example(n, at) {
  const version = '2026-0' + n;
  const filename = target.edition + '_' + version + '.zim';
  const source = target.directory + filename;
  const data = payload(n);
  const links = [{ type: 'application/x-zim', rel: 'http://opds-spec.org/acquisition/open-access',
    href: source, length: String(data.length) }];
  const checksum = digest(data) + '  ' + filename;
  return { row: { ...tags, provider: 'kiwix', links, checksum },
    evidence: { ...target, source, version, revision: n, entry: { links }, checksum,
      download_bytes: data.length, media_hash: digest(data), indexBytes: 15,
      privateCopy: true, license: policy.license, termsHash: policy.termsHash,
      observedAt: at, expiresAt: at + 2 * hour } };
}
const first = example(1, now);
const second = example(2, now + hour);
const map = { ...tags, provider: 'protomaps', edition: 'example', version: '1',
  bytes: payload(1).length, sha256: digest(payload(1)) };
const course = { ...tags, provider: 'kolibri', public: true, id: 'a'.repeat(32), version: 6, published_size: 700 };
const input = {
  selection: { providers: ['kiwix', 'protomaps', 'kolibri', 'openstax', 'phet'], language: 'es', region: 'example' },
  rows: [first.row, { ...first.row, title: 'Excluded', languages: ['en'] }, course, map,
    { ...tags, provider: 'openstax', edition: 'example' }, { ...tags, provider: 'phet', edition: 'example' }],
  releases: [{ provider: 'fdroid', version: { packageName: 'org.example.test', versionName: '1', versionCode: 1 } },
    { provider: 'github', repositoryId: 10, releaseId: 12, asset: { id: 15, state: 'uploaded', name: 'example.apk', size: 30 } }],
  appSources: ['fdroid', 'github'], availableBytes: 5
};
const cli = value => spawnSync(process.execPath, [require.resolve('./prepare-resources')],
  { input: JSON.stringify(value), encoding: 'utf8' });

test('real stdin review filters local choices, keeps channels and software separate', () => {
  const output = cli(input);
  assert.equal(output.status, 0, output.stderr);
  for (const label of ['Kiwix', '2026-01', 'Kolibri', 'Whole channel · 700 bytes', 'Protomaps', 'OpenStax',
    'PhET', 'F-Droid', 'GitHub', 'exceeds available space', 'Local status · unknown'])
    assert.ok(output.stdout.includes(label), label);
  assert.doesNotMatch(output.stdout, /Excluded|https:|private verified|update available/);
  assert.equal(list(input).resources[1].payloadExceedsSpace, null);
  assert.match(cli({ ...input, selection: { providers: [] }, appSources: [] }).stdout, /No matching/);
  assert.equal(list({ ...input, appSources: ['fdroid'] }).software.length, 1);
});

test('CLI rejects state injection, malformed labels and oversized input without echo', () => {
  for (const change of [{ current: first.evidence }, { planner: {} }, { availableBytes: -1 },
    { rows: [{ ...course, title: 'Bad\nlabel' }] }, { rows: ['x'.repeat(262145)] }]) {
    const output = cli({ ...input, ...change });
    assert.equal(output.status, 1);
    assert.equal(output.stdout, '');
    assert.doesNotMatch(output.stderr, /label|https:|fictional/);
  }
});

async function seed() {
  const api = ownerPreparation(target);
  const p = api.planner;
  p.configure(policy, now);
  const { pending } = p.plan(env(now), first.evidence);
  const proof = await p.verify(pending, [payload(1)]);
  p.finish(pending, now, { proof, indexedDigest: digest(payload(1)), readbackDigest: digest(payload(1)),
    currentTermsHash: policy.termsHash, license: policy.license, privateCopy: true });
  return api;
}

test('off by default and exact new-stage budget, read-only deadline and missing space', () => {
  const { planner, inspect } = ownerPreparation(target);
  assert.equal(inspect(first.row, env(now)).state, 'off');
  planner.configure(policy, now);
  const before = planner.plan(env(now), first.evidence);
  const total = payload(1).length + 15 + 200;
  const view = inspect(first.row, { now, availableBytes: total });
  assert.equal(view.status, 'not prepared');
  assert.equal(view.storage.requiredBytes, total);
  assert.equal(view.storage.fits, true);
  assert.equal(view.attemptDeadline, now + 30000);
  assert.equal(view.nextCheckAt, null);
  assert.equal(inspect(first.row, { now, availableBytes: total - 1 }).storage.fits, false);
  assert.equal(inspect(first.row, { now }).storage.fits, null);
  assert.deepEqual(planner.snapshot(), before);
});

test('successful private receipt, due, update, timeout and failed replacement retain the exact old reference', async () => {
  const { planner, inspect } = await seed();
  const due = now + hour;
  assert.equal(inspect(first.row, env(now)).status, 'private verified');
  assert.equal(inspect(first.row, env(now)).nextCheckAt, due);
  assert.equal(inspect(first.row, env(due)).status, 'last working');
  const { pending } = planner.plan(env(due), second.evidence);
  const v = inspect(second.row, env(due));
  assert.equal(v.status, 'update available');
  assert.equal(v.lastWorkingVersion, '2026-01');
  assert.equal(inspect(second.row, env(pending.deadline)).status, 'unknown');
  const failed = planner.finish(pending, due + 1, null);
  assert.equal(inspect(second.row, env(due + 1)).nextCheckAt, failed.nextCheckAt);
  assert.equal(inspect(first.row, env(due + 1)).status, 'last working');
  assert.equal(inspect(second.row, env(due + 1)).status, 'unknown');
});

test('region, language, missing checksum, exact directory and changed terms cannot inherit status', async () => {
  const { planner, inspect } = await seed();
  for (const change of [{ region: 'other' }, { languages: ['en'] }])
    assert.throws(() => inspect({ ...first.row, ...change }, env(now)));
  const [link] = first.row.links;
  assert.throws(() => inspect({ ...first.row, links: [{ ...link, href: link.href.replace('/example/', '/other/') }] }, env(now)));
  assert.equal(inspect({ ...first.row, checksum: null }, env(now)).status, 'unknown');
  const due = now + hour;
  planner.plan(env(due), { ...second.evidence, termsHash: digest('changed') });
  const v = inspect(second.row, env(due));
  assert.equal(v.state, 'review-rights');
  assert.equal(v.status, 'unknown');
  assert.equal(v.nextCheckAt, null);
});

test('map origin is independently pinned and channel totals cannot fill a storage budget', () => {
  const t = { ...target, provider: 'pmtiles', edition: map.edition, directory: 'https://maps.invalid/local/' };
  const { planner, inspect } = ownerPreparation(t);
  const source = t.directory + map.edition + '.pmtiles';
  planner.configure(policy, now);
  planner.plan(env(now), { ...first.evidence, ...t, version: map.version, source });
  assert.equal(inspect(map, env(now)).status, 'unknown');
  assert.equal(inspect(map, { ...env(now), source }).status, 'not prepared');
  const k = { ...target, provider: 'kolibri', edition: course.id, directory: null };
  const api = ownerPreparation(k);
  api.planner.configure(policy, now);
  api.planner.plan(env(now), { ...k, channel: { public: true, id: course.id, published_size: 700, version: 6 } });
  const v = api.inspect(course, env(now));
  assert.equal(v.state, 'channel-metadata-only');
  assert.equal(v.storage.requiredBytes, null);
  assert.equal(v.status, 'unknown');
});

test('owner display separates next planned check, deadline and retained private version', async () => {
  const { planner, describe } = await seed();
  const due = now + hour;
  const ready = describe(first.row, env(now));
  assert.ok(ready.includes(new Date(due).toISOString()));
  assert.match(ready, /private verified/);
  planner.plan(env(due), second.evidence);
  const next = describe(second.row, { now: due, availableBytes: 1 });
  assert.match(next, /update available/);
  assert.match(next, /Last working private version · 2026-01/);
  assert.match(next, /Attempt deadline/);
  assert.match(next, /226 bytes/);
  assert.match(next, /insufficient/);
  assert.doesNotMatch(next, /Next planned check|https:/);
});
