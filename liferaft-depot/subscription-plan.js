'use strict';

// Owner-process decisions only. No network, scheduler, path access or publication.
// The caller authenticates the selected target, rights review and observations.
const { createHash } = require('node:crypto');
const { kiwixCandidate, kolibriCandidate } = require('./discovery');
const { MAX_CHUNK } = require('./transfer');

const SCHEMA = 'liferaft.private-subscription/1';
const MINUTE = 60000;
const DAY = 1440 * MINUTE;
const whole = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => whole(n) && n > 0;
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const slug = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v);
// Reviewed identifiers supported by this first planner. No inference from provider.
const supported = id => ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'ODbL-1.0'].includes(id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const freeze = Object.freeze;

function check(ok, reason) {
  if (!ok) throw Error(reason);
}

function selection(t) {
  const { provider, edition, language, region, directory } = t;
  check(['kiwix', 'pmtiles', 'file', 'kolibri'].includes(provider) &&
    slug(edition) && slug(region) && typeof language === 'string' &&
    /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(language) && language.length <= 35, 'selection');
  if (provider === 'kolibri') {
    check(/^[a-f0-9]{32}$/.test(edition) && directory === null, 'channel');
  } else {
    check(typeof directory === 'string' && directory.length <= 240 &&
      /^https:\/\/[a-z0-9.-]+\/(?:[a-zA-Z0-9_-]+\/)*$/.test(directory) &&
      new URL(directory).href === directory, 'directory');
    if (provider === 'kiwix') check(/^https:\/\/lb\.download\.kiwix\.org\/zim\/[a-zA-Z0-9_-]+\/$/.test(directory), 'directory');
    if (provider === 'file') check(/\.(pdf|txt)$/.test(edition), 'file');
  }
  return freeze({ provider, edition, language, region, directory });
}

const OFF = freeze({ enabled: false, onlineAllowed: false, paused: false, cadenceMs: DAY,
  maxBytes: 0, reserveBytes: 0, timeoutMs: 30 * MINUTE, license: null, termsHash: null });

function settings(p) {
  const { enabled, onlineAllowed, paused, cadenceMs, maxBytes, reserveBytes, timeoutMs, license, termsHash } = p;
  check([enabled, onlineAllowed, paused].every(v => typeof v === 'boolean') &&
    whole(cadenceMs) && cadenceMs >= 60 * MINUTE && cadenceMs <= 90 * DAY &&
    positive(maxBytes) && positive(reserveBytes) && positive(timeoutMs) && timeoutMs <= DAY &&
    supported(license) && hash(termsHash), 'policy');
  return freeze({ enabled, onlineAllowed, paused, cadenceMs, maxBytes, reserveBytes, timeoutMs, license, termsHash });
}

// Project fixed primitive fields. Never persist input metadata, search terms,
// provider instructions, user identifiers or URL parameters.
function observation(target, candidate, restored = false) {
  const { provider, edition, language, region, directory } = target;
  check(candidate && candidate.provider === provider && candidate.edition === edition &&
    candidate.language === language && candidate.region === region, 'selection-changed');
  if (provider === 'kolibri') {
    const channel = kolibriCandidate(candidate.channel);
    check(channel.channel_id === edition, 'channel');
    throw Error('channel-metadata-only');
  }
  const { version, revision, source, download_bytes, media_hash, indexBytes, license, termsHash,
    observedAt, expiresAt } = candidate;
  check(positive(revision) && slug(version) && !/^(unknown|latest|none|current)$/i.test(version), 'version-unknown');
  check(positive(download_bytes) && whole(indexBytes), 'size-unknown');
  check(hash(media_hash), 'digest-unknown');
  check(supported(license) && hash(termsHash) && candidate.privateCopy === true, 'rights-unknown');
  check(positive(observedAt) && positive(expiresAt) && observedAt < expiresAt, 'freshness-unknown');
  if (provider === 'kiwix') {
    check(/^\d{4}-(?:0[1-9]|1[0-2])[a-z]?$/.test(version), 'version-unknown');
    const name = edition + '_' + version + '.zim';
    check(source === directory + name, 'source-changed');
    if (!restored) {
      const zim = kiwixCandidate(candidate.entry, candidate.checksum);
      check(zim.source === source && zim.download_bytes === download_bytes &&
        zim.media_hash === media_hash, 'source-changed');
    }
  } else {
    const name = provider === 'pmtiles' ? edition + '.pmtiles' : edition;
    check(source === directory + name, 'source-changed');
  }
  return freeze({ provider, edition, language, region, version, revision, source, download_bytes,
    media_hash, indexBytes, license, termsHash, privateCopy: true, observedAt, expiresAt });
}

function artifact(item) {
  const { observedAt, expiresAt, ...identity } = item;
  return identity;
}

function subscription(input, checkpoint = null) {
  const target = selection(input);
  let policy = OFF, current = null, pending = null, failures = 0, nextCheckAt = null, lastTime = 0;
  let state = 'off';
  // Only restore the last known good reference from authenticated owner storage.
  // A serialized proposal, approval or verification proof never resumes itself.
  if (checkpoint !== null) {
    check(checkpoint.schema === SCHEMA && checkpoint.guestPublish === false &&
      same(selection(checkpoint.target), target) && whole(checkpoint.lastTime), 'checkpoint');
    lastTime = checkpoint.lastTime;
    if (checkpoint.current !== null) current = observation(target, checkpoint.current, true);
  }
  function snapshot() {
    return freeze({ schema: SCHEMA, target, policy, current, pending, failures, nextCheckAt,
      state, lastTime, guestPublish: false });
  }
  function clock(now) {
    check(positive(now) && now <= Number.MAX_SAFE_INTEGER - 100 * DAY && now >= lastTime, 'clock');
    lastTime = now;
  }
  function stop(reason, next = null) {
    pending = null;
    state = reason;
    nextCheckAt = next;
    return snapshot();
  }
  function permission() {
    if (!policy.enabled) return 'off';
    if (policy.paused) return 'paused';
    if (!policy.onlineAllowed) return 'online-not-allowed';
    return null;
  }
  function configure(p, now) {
    const replacement = settings(p);
    clock(now);
    policy = replacement;
    failures = 0;
    const reason = permission();
    return stop(reason || 'check-due', reason ? null : now);
  }
  function fail(now, reason) {
    failures = Math.min(failures + 1, 10);
    return stop(reason, now + Math.min(policy.cadenceMs, 5 * MINUTE * 2 ** (failures - 1)));
  }
  function fresh(item, now) {
    return item.observedAt <= now && now < item.expiresAt && now - item.observedAt < policy.cadenceMs;
  }

  function plan({ now, online, availableBytes }, candidate) {
    clock(now);
    if (permission()) return stop(permission());
    if (pending && now >= pending.deadline) return fail(now, 'timeout');
    if (pending && !fresh(pending.item, now)) return fail(now, 'stale');
    if (!pending && (nextCheckAt === null || now < nextCheckAt)) return snapshot();
    if (online !== true) return stop('offline', now + 5 * MINUTE);
    if (pending) {
      if (candidate === undefined) return snapshot();
      if (candidate === null) return fail(now, 'check-failed');
      if (candidate.privateCopy !== true || candidate.license !== policy.license ||
          candidate.termsHash !== policy.termsHash) return stop('review-rights');
      try {
        if (same(observation(target, candidate), pending.item)) return snapshot();
      } catch { /* A malformed replacement invalidates the previous attempt. */ }
      return fail(now, 'observation-changed');
    }
    if (candidate === undefined) return stop('check-due', now);
    if (candidate === null) return fail(now, 'check-failed');
    let item;
    try {
      item = observation(target, candidate);
    } catch (error) {
      return fail(now, ['selection-changed', 'channel-metadata-only', 'version-unknown',
        'size-unknown', 'digest-unknown', 'rights-unknown', 'freshness-unknown',
        'source-changed'].includes(error.message) ? error.message : 'invalid-metadata');
    }
    if (!fresh(item, now)) return fail(now, 'stale');
    if (item.license !== policy.license || item.termsHash !== policy.termsHash) return stop('review-rights');
    if (current) {
      if (item.revision < current.revision || (target.provider === 'kiwix' && item.version < current.version))
        return fail(now, 'rollback');
      if (same(artifact(current), artifact(item))) {
        failures = 0;
        current = item;
        return stop('current', Math.min(item.observedAt + policy.cadenceMs, item.expiresAt));
      }
      if (item.revision === current.revision || item.version === current.version)
        return fail(now, 'edition-conflict');
    }
    if (item.download_bytes > policy.maxBytes) return stop('over-budget');
    const needed = item.download_bytes + item.indexBytes + policy.reserveBytes;
    if (!whole(needed) || !whole(availableBytes) || needed > availableBytes) return fail(now, 'space');
    pending = freeze({ item, deadline: Math.min(now + policy.timeoutMs, item.expiresAt,
      item.observedAt + policy.cadenceMs) });
    state = 'stage-private';
    nextCheckAt = pending.deadline;
    return snapshot();
  }

  // Chunks must come from the immutable local stage. No files are opened here.
  // A proof belongs only to the in-process attempt that verified those bytes.
  const proofs = new WeakSet();
  async function verify(attempt, chunks) {
    check(pending && pending === attempt, 'attempt');
    let bytes = 0;
    const h = createHash('sha256');
    for await (const chunk of chunks) {
      check(pending === attempt && Buffer.isBuffer(chunk) && chunk.length > 0 &&
        chunk.length <= MAX_CHUNK && chunk.length <= attempt.item.download_bytes - bytes, 'chunk');
      bytes += chunk.length;
      h.update(chunk);
    }
    check(pending === attempt && bytes === attempt.item.download_bytes &&
      h.digest('hex') === attempt.item.media_hash, 'integrity');
    const proof = freeze({ attempt });
    proofs.add(proof);
    return proof;
  }

  // The trusted local reader must index and reread the same immutable stage.
  // Only this private manifest reference changes. No reader or guest activation.
  function finish(attempt, now, result) {
    check(pending && pending === attempt, 'attempt');
    clock(now);
    const { item, deadline } = pending;
    if (now >= deadline) return fail(now, 'timeout');
    if (!result || result.proof?.attempt !== pending || !proofs.delete(result.proof))
      return fail(now, 'verification-failed');
    if (result.indexedDigest !== item.media_hash || result.readbackDigest !== item.media_hash)
      return fail(now, 'index-or-readback-failed');
    if (result.currentTermsHash !== policy.termsHash || result.license !== policy.license ||
        result.privateCopy !== true) return stop('review-rights');
    current = item;
    failures = 0;
    return stop('current', Math.min(item.observedAt + policy.cadenceMs, item.expiresAt));
  }
  // Read only. lastTime also advances on skipped checks and configuration.
  function review(now) {
    check(positive(now) && now >= lastTime, 'clock');
    let source = null, comparison = 'unknown';
    if (pending && now < pending.deadline) {
      source = pending.item;
      comparison = current ? 'newer-revision' : 'first-candidate';
    } else if (state === 'current' && fresh(current, now)) {
      source = current;
      comparison = 'matches';
    } else if (state === 'current' || state === 'check-due') {
      comparison = 'due';
    } else if (state === 'check-failed') {
      comparison = 'check-failed';
    }
    return freeze({
      provider: target.provider, edition: target.edition,
      privateVersion: current?.version ?? null, privateObservedAt: current?.observedAt ?? null,
      sourceVersion: source?.version ?? null, sourceObservedAt: source?.observedAt ?? null,
      comparison, state, nextCheckAt: pending ? null : nextCheckAt, stageDeadline: pending?.deadline ?? null,
    });
  }
  return freeze({ snapshot, configure, plan, verify, finish, review });
}

module.exports = { subscription };
