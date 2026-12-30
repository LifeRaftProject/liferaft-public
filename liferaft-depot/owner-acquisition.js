'use strict';

// Local owner host only. No catalog-supplied transport, URLs or authority.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { addAbortListener } = require('node:events');
const { readCatalog } = require('./catalog');
const { normalize } = require('./provider-registry');
const { guardedSession, MAX_CHUNK } = require('./transfer');

const active = new Set();
const spent = new WeakSet(); // One host-issued revocation signal per operation.
const freeze = Object.freeze;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const whole = n => Number.isSafeInteger(n) && n >= 0;
function check(ok, reason) {
  if (!ok) throw Error(reason);
}

// Publication and installation are never part of this contract. The trusted
// owner host must bind an independently reviewed record to this exact scope.
function acquisition({ root, catalogBytes, signature, trustedKey, minimumRevision,
  row, review, grant, revoked, authorize, clock, availableBytes, readRange }) {
  check(typeof guardedSession === 'function', 'guard-required');
  check(revoked instanceof AbortSignal && !revoked.aborted, 'revoked');
  check(Buffer.isBuffer(catalogBytes) && catalogBytes.length <= 4 * 1024 * 1024 &&
    Buffer.isBuffer(signature) && signature.length === 64 && whole(minimumRevision), 'catalog');
  const signed = { catalogBytes: Buffer.from(catalogBytes), signature: Buffer.from(signature),
    trustedKey, minimumRevision };
  const catalog = readCatalog(signed.catalogBytes, signed.signature, trustedKey, { minimumRevision });
  const card = normalize(row);
  const { id, language, termsHash, expiresAt, reserveBytes, maxBytes } = review;
  const entry = catalog.entries.find(e => e.manifest.id === id);
  check(entry && entry.storage === 'disk' && entry.rights === 'redistributable' &&
    ['kiwix', 'protomaps'].includes(card.provider) && card.version &&
    !/^(unknown|latest|current|none)$/i.test(card.version) &&
    card.sha256 === entry.media_hash && card.bytes === entry.download_bytes &&
    card.region === entry.region && card.languages.includes(language) &&
    entry.languages.includes(language) && card.declaredLicense === entry.license &&
    ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'ODbL-1.0'].includes(entry.license), 'metadata');
  check(review.privateCopy === true && review.catalog === hash(signed.catalogBytes) &&
    review.card === hash(JSON.stringify(card)) && typeof termsHash === 'string' &&
    /^[0-9a-f]{64}$/.test(termsHash) && whole(expiresAt), 'review');
  check(whole(reserveBytes) && reserveBytes > 0 && whole(maxBytes) &&
    card.bytes <= maxBytes && maxBytes <= 64 * 1024 * 1024, 'budget');
  const scope = freeze({ id, revision: catalog.revision, catalog: review.catalog, card: review.card,
    version: entry.manifest.version, digest: entry.media_hash, bytes: card.bytes,
    provider: card.provider, edition: card.edition, release: card.version, language,
    region: card.region, license: entry.license, termsHash, expiresAt, maxBytes, reserveBytes });
  const stop = new AbortController();
  const signal = AbortSignal.any([revoked, stop.signal]);
  let state = 'ready', received = 0, last = 0, reason = null;

  function halt(why) {
    reason ??= why;
    stop.abort();
    throw Error(reason);
  }
  let deadline = expiresAt;
  function tick() {
    const now = clock();
    if (!whole(now) || now === 0 || now < last || now >= deadline) halt('expired');
    last = now;
  }
  function live(action) {
    if (signal.aborted) halt('revoked');
    let ok;
    try {
      ok = authorize(grant, scope, action);
      if (ok instanceof Promise) ok.catch(() => {});
    } catch { halt('revoked'); }
    if (ok !== true || signal.aborted) halt('revoked');
    tick();
  }
  function space() {
    const free = availableBytes();
    const needed = scope.bytes - received + entry.installed_bytes + reserveBytes;
    if (!whole(free) || !whole(needed) || free < needed) halt('space');
  }
  function cancel() {
    if (!['ready', 'reading', 'verifying'].includes(state) || signal.aborted) return false;
    if (state === 'verifying' && fs.existsSync(path.join(root, scope.digest + '.lrpack'))) return false;
    spent.add(revoked);
    reason = 'cancelled';
    state = 'cancelled';
    stop.abort();
    return true;
  }

  async function chunk(length) {
    let listener;
    try {
      live('source');
      const aborted = new Promise((_, reject) => {
        listener = addAbortListener(signal, () => reject(Error('aborted')));
      });
      const read = Promise.resolve().then(() => {
        live('source');
        return readRange(scope, received, length, signal);
      });
      const value = await Promise.race([aborted, read]);
      live('source');
      if (value?.offset !== received || !Buffer.isBuffer(value.data) || value.data.length !== length)
        halt('range');
      return Buffer.from(value.data);
    } finally { listener?.[Symbol.dispose](); }
  }

  async function execute(discard) {
    check(state === 'ready' && !spent.has(revoked), 'new-approval-required');
    spent.add(revoked);
    state = 'opening';
    let lock, timer;
    try {
      const operation = discard ? 'discard' : 'open';
      tick();
      // Cap before the first authorization callback. The sum cannot exceed expiresAt.
      deadline = last + Math.min(900000, expiresAt - last);
      live(operation);
      timer = setTimeout(() => { reason ??= 'expired'; stop.abort(); }, deadline - last);
      const stat = fs.lstatSync(root);
      check(path.isAbsolute(root) && fs.realpathSync(root) === root && stat.isDirectory() &&
        stat.uid === process.geteuid() && (stat.mode & 0o7777) === 0o700, 'private-root');
      const key = path.join(root, scope.digest);
      check(!active.has(key), 'busy');
      active.add(key);
      lock = key;
      const transfer = guardedSession(root, { ...signed, id, approvedIds: [id], availableBytes: maxBytes,
        finishGuard: { signal, authorize: verified => {
          if (!Object.keys(verified).every(k => verified[k] === scope[k])) halt('scope');
          space();
          live('finish');
          return true;
        } } });
      received = transfer.status().received;
      if (discard) {
        live('discard');
        transfer.discard(true);
        received = 0;
        state = 'discarded';
      } else {
        state = 'reading';
        while (received < scope.bytes) {
          space();
          const data = await chunk(Math.min(MAX_CHUNK, scope.bytes - received));
          space();
          live('append');
          received = transfer.append(received, data).received;
          tick();
        }
        state = 'verifying';
        await transfer.finish();
        live('receipt');
        state = 'verified-private';
      }
      return status();
    } catch (error) {
      reason ??= signal.aborted ? 'revoked' :
        ['integrity', 'busy', 'verified-store', 'private-root'].includes(error?.message) ?
          error.message : 'interrupted';
      state = reason === 'cancelled' ? 'cancelled' : 'held';
      throw Error(reason);
    } finally {
      clearTimeout(timer);
      if (lock) active.delete(lock);
      stop.abort();
    }
  }

  function status() {
    const next = reason === 'integrity' ? 'review-damaged-copy' :
      reason === 'space' ? 'check-space-and-review' :
      reason === 'busy' ? 'wait-and-review' :
      reason ? 'review-again' : null;
    return freeze({ state, reason, next, received, total: scope.bytes,
      readerActive: false, guestPublish: false });
  }
  return freeze({ run: () => execute(false), discard: () => execute(true), cancel, status });
}

module.exports = { acquisition };
