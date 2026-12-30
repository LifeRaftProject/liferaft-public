'use strict';

// Trusted owner process only. No default provider, transport or rights authority.
// Discovery metadata supplies only the Gutenberg ID. Never use its links.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { MAX_CHUNK } = require('./transfer');
const { verifyPayload } = require('./catalog');

const MAX_BYTES = 8 * 1024 * 1024;
const RESERVE = 16 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const positive = n => Number.isSafeInteger(n) && n > 0;
function requireThat(ok, message) {
  if (!ok) throw Error(message);
}

function mirrorBase(value) {
  requireThat(typeof value === 'string' && value.length <= 240 &&
    /^https:\/\/[a-z0-9.-]+\/(?:[a-zA-Z0-9_-]+\/)*$/.test(value), 'mirror');
  const url = new URL(value);
  const labels = url.hostname.split('.');
  requireThat(value === url.href && labels.length > 1 &&
    labels.every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) &&
    /^[a-z]{2,63}$/.test(labels.at(-1)) && !/(^|\.)gutenberg\.org$/.test(url.hostname), 'mirror');
  return value;
}

// reviewFor is an independent, current, authenticated private evidence lookup.
// It must verify the cited records and the exact mirror edition before returning.
function describe(base, jurisdiction, reviewFor, id, budget) {
  requireThat(positive(id) && positive(budget) && budget <= MAX_BYTES, 'budget');
  const r = reviewFor(id);
  const url = base + 'cache/epub/' + id + '/pg' + id + '.txt';
  requireThat(r?.provider === 'gutenberg' && r.id === id && r.source === url &&
    r.format === 'txt' && typeof r.version === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(r.version) &&
    typeof r.etag === 'string' && /^"[a-zA-Z0-9._-]{1,100}"$/.test(r.etag), 'edition');
  requireThat(positive(r.bytes) && r.bytes <= budget && (r.sha256 === null || hash(r.sha256)), 'metadata');
  requireThat(r.jurisdiction === jurisdiction && positive(r.expires) && r.expires > Date.now() &&
    r.disposition === 'public-domain' && r.access === 'unrestricted' && r.drm === 'none' &&
    r.loan === false && r.privateCopy === true && r.machineAccess === true &&
    hash(r.reviewDigest) && hash(r.edition) && hash(r.mirrorPolicy), 'rights');
  for (const field of ['translation', 'illustrations', 'commentary']) {
    requireThat(r[field] === 'absent' || hash(r[field]), 'rights');
  }
  const item = {
    action: 'stage-private-text', id, source: url, version: r.version, format: 'txt',
    etag: r.etag, bytes: r.bytes, budget, sha256: r.sha256, jurisdiction, expires: r.expires,
    reviewDigest: r.reviewDigest, edition: r.edition, translation: r.translation,
    illustrations: r.illustrations, commentary: r.commentary, mirrorPolicy: r.mirrorPolicy
  };
  return Object.freeze({ ...item, binding: digest(JSON.stringify(item)) });
}

function space(root, remaining) {
  const stats = fs.statfsSync(root, { bigint: true });
  requireThat(stats.bavail * stats.bsize >= BigInt(remaining + RESERVE), 'space');
}

function privateRoot(root) {
  const stat = fs.lstatSync(root);
  requireThat(process.platform !== 'win32' && stat.isDirectory() && stat.uid === process.getuid() &&
    (stat.mode & 0o077) === 0 && fs.realpathSync(root) === root, 'directory');
}

function textCheck(data, id) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  const start = '*** START OF THE PROJECT GUTENBERG EBOOK ' + id + ' ***';
  const end = '*** END OF THE PROJECT GUTENBERG EBOOK ' + id + ' ***';
  const at = text.indexOf(start);
  const last = text.lastIndexOf(end);
  requireThat(at >= 0 && at < 16384 && last > at + start.length &&
    text.slice(at + start.length, last).trim() && !/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/u.test(text) &&
    !/^\s*<(?:!doctype|html|\?xml)\b/i.test(text), 'text');
}

// Stop waiting even when an injected transport stalls. No late continuation
// owns the file descriptor. The transport must still cancel its own I/O.
async function bounded(pending, stop) {
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(Error('cancelled'));
    stop.addEventListener('abort', abort, { once: true });
    if (stop.aborted) abort();
  });
  try {
    return await Promise.race([pending, cancelled]);
  } finally {
    stop.removeEventListener('abort', abort);
  }
}

// The transport must support cancellation and must never follow redirects.
// The service supplies a single trusted private root and serializes its writers.
function bookStager({ root, mirror, jurisdiction, reviewFor, consumeApproval, stillAuthorized, transport }) {
  const base = mirrorBase(mirror);
  requireThat(typeof jurisdiction === 'string' && /^[A-Z]{2}$/.test(jurisdiction) &&
    [reviewFor, consumeApproval, stillAuthorized, transport].every(f => typeof f === 'function'), 'policy');
  const proposals = new WeakSet();
  let busy = false;

  function propose(id, budget) {
    const item = describe(base, jurisdiction, reviewFor, id, budget);
    proposals.add(item);
    return item;
  }

  async function stage(item, signal) {
    requireThat(!busy && proposals.delete(item), 'proposal');
    busy = true;
    let dir, fd, complete = false;
    const controller = new AbortController();
    try {
      const signals = [controller.signal, AbortSignal.timeout(60000)];
      if (signal) signals.push(signal);
      const stop = AbortSignal.any(signals);
      const current = () => {
        stop.throwIfAborted();
        requireThat(describe(base, jurisdiction, reviewFor, item.id, item.budget).binding === item.binding, 'changed');
      };
      const check = () => {
        current();
        requireThat(stillAuthorized(item.binding) === true, 'revoked');
      };
      current();
      privateRoot(root);
      space(root, item.bytes);
      requireThat(consumeApproval(item) === true, 'approval');
      check();
      dir = fs.mkdtempSync(path.join(root, 'edition-'));
      const part = path.join(dir, 'input.part');
      fd = fs.openSync(part, 'wx+', 0o600);
      const response = await bounded(transport(item.source, {
        method: 'GET', signal: stop, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { 'If-Match': item.etag, 'Accept-Encoding': 'identity', Accept: 'text/plain' }
      }), stop);
      check();
      requireThat(response.status === 200 && response.url === item.source && response.redirected === false, 'source');
      const h = response.headers;
      requireThat(h.get('content-length') === String(item.bytes) && h.get('etag') === item.etag &&
        [null, 'identity'].includes(h.get('content-encoding')) && h.get('content-range') === null &&
        /^text\/plain(?:;\s*charset=utf-8)?$/i.test(h.get('content-type')), 'response');
      let total = 0, chunks = 0;
      const received = createHash('sha256');
      const body = response.body;
      const iterator = body[Symbol.asyncIterator]?.() ?? body[Symbol.iterator]();
      for (;;) {
        stop.throwIfAborted();
        const { done, value: chunk } = await bounded(iterator.next(), stop);
        if (done) break;
        stop.throwIfAborted();
        requireThat(++chunks <= 4096 && chunk instanceof Uint8Array && chunk.length > 0 && chunk.length <= MAX_CHUNK &&
          chunk.length <= item.bytes - total, 'chunk');
        requireThat(stillAuthorized(item.binding) === true && item.expires > Date.now(), 'revoked');
        space(root, item.bytes - total);
        received.update(chunk);
        let offset = 0;
        while (offset < chunk.length) {
          const n = fs.writeSync(fd, chunk, offset, chunk.length - offset, total + offset);
          requireThat(n > 0, 'write');
          offset += n;
        }
        total += offset;
      }
      requireThat(total === item.bytes, 'incomplete');
      fs.fsyncSync(fd);
      const stat = fs.fstatSync(fd);
      requireThat(stat.isFile() && stat.nlink === 1 && stat.size === total, 'file');
      const data = Buffer.alloc(total);
      let read = 0;
      while (read < total) {
        const n = fs.readSync(fd, data, read, total - read, read);
        requireThat(n > 0, 'readback');
        read += n;
      }
      const sha256 = digest(data);
      requireThat(sha256 === received.digest('hex'), 'readback');
      if (item.sha256 !== null) verifyPayload(data, { download_bytes: total, media_hash: item.sha256 });
      textCheck(data, item.id);
      check();
      privateRoot(root);
      privateRoot(dir);
      const onDisk = fs.lstatSync(part);
      requireThat(onDisk.isFile() && onDisk.dev === stat.dev && onDisk.ino === stat.ino &&
        onDisk.nlink === 1 && onDisk.size === total, 'file');
      const file = path.join(dir, 'private.stage');
      fs.renameSync(part, file);
      fs.closeSync(fd);
      fd = undefined;
      complete = true;
      return Object.freeze({ file, binding: item.binding, bytes: total, sha256,
        digestMatched: item.sha256 !== null, status: 'private-staged', shareable: false });
    } finally {
      controller.abort();
      busy = false;
      try {
        if (fd !== undefined) fs.closeSync(fd);
      } finally {
        if (dir && !complete) fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  return { propose, stage };
}

module.exports = { bookStager };
