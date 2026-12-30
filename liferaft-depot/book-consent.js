'use strict';

// Owner process only. No provider client, configured trust key or live route.
const { createHash, randomBytes, verify } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { performance } = require('node:perf_hooks');
const { bookStager } = require('./book-stage');

// Listed as a mirror at https://www.gutenberg.org/MIRRORS.ALL.
// This restricts the origin. An exact file still needs independent review.
const MIRROR = 'https://gutenberg.pglaf.org/';
const sha = data => createHash('sha256').update(data).digest('hex');
const keys = [
  'schema', 'provider', 'id', 'title', 'source', 'version', 'format', 'etag', 'bytes', 'sha256',
  'jurisdiction', 'reviewedAt', 'expires', 'disposition', 'access', 'drm', 'loan', 'privateCopy',
  'machineAccess', 'edition', 'translation', 'illustrations', 'commentary', 'mirrorPolicy'
];

function check(ok) {
  if (!ok) throw Error('book review unavailable');
}

// Only canonical compact UTF-8 in the order above. The signer attests that
// every applicable component and the mirror terms have been reviewed.
function signedReview(envelope, key, id) {
  const { bytes, signature } = envelope;
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 8192 &&
    Buffer.isBuffer(signature) && signature.length === 64 &&
    key?.type === 'public' && key.asymmetricKeyType === 'ed25519' && verify(null, bytes, key, signature));
  let doc;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw Error('invalid review');
  }
  check(doc && Object.keys(doc).length === keys.length && keys.every(k => Object.hasOwn(doc, k)));
  const canonical = Object.fromEntries(keys.map(k => [k, doc[k]]));
  check(Buffer.from(JSON.stringify(canonical)).equals(bytes));
  check(doc.schema === 'liferaft.book-private-review/1' && doc.id === id &&
    typeof doc.title === 'string' && doc.title.length <= 180 && doc.title.trim() &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(doc.title) &&
    Number.isSafeInteger(doc.reviewedAt) && doc.reviewedAt > 0 && doc.reviewedAt <= Date.now() &&
    Number.isSafeInteger(doc.expires) && doc.expires > Date.now() &&
    typeof doc.sha256 === 'string' && /^[0-9a-f]{64}$/.test(doc.sha256));
  // bookStager also checks jurisdiction, format, ETag, edition, permissions,
  // byte budget, component references and exact path before displaying a prompt.
  return Object.freeze({ ...doc, reviewDigest: sha(bytes) });
}

async function terminal(question, signal) {
  check(process.stdin.isTTY === true && process.stdout.isTTY === true);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question, { signal });
  } finally {
    rl.close();
  }
}

// The host supplies trusted dependencies, never CLI flags or discovery fields.
// currentGrant returns a fresh opaque owner-session identity and the current
// trusted review digest for this ID, or null after sign-out or withdrawal.
function ownerBookReview({ root, jurisdiction, trustedKey, currentGrant, transport, ask = terminal }) {
  let busy = false;
  return async function request(id, budget, envelope, signal) {
    check(!busy && Number.isSafeInteger(id) && id > 0);
    busy = true;
    try {
      const review = signedReview(envelope, trustedKey, id);
      const session = currentGrant(id)?.session;
      check(session !== null && typeof session === 'object');
      const started = performance.now();
      const stop = AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]);
      function current() {
        const grant = currentGrant(id);
        return !stop.aborted && performance.now() - started < 120000 &&
          grant?.session === session && grant.reviewDigest === review.reviewDigest &&
          Date.now() >= review.reviewedAt && Date.now() < review.expires;
      }
      let approved = null, active = null;
      const stager = bookStager({
        root, jurisdiction, mirror: MIRROR, transport,
        reviewFor: number => number === id && current() ? review : null,
        consumeApproval: proposal => {
          if (approved !== proposal || !current()) return false;
          approved = null;
          active = proposal.binding;
          return true;
        },
        stillAuthorized: binding => active === binding && current()
      });
      const item = stager.propose(id, budget);
      const nonce = randomBytes(8).toString('hex');
      const phrase = 'STAGE ' + id + ' ' + nonce;
      const question = [
        'Stage one private UTF-8 text file? Nothing will be shared.',
        'Gutenberg #' + id + ' · ' + review.title,
        'Mirror ' + MIRROR + ' · Version ' + item.version + ' · ETag ' + item.etag,
        'Public domain reviewed for ' + jurisdiction + ' · Review expires ' + new Date(review.expires).toISOString(),
        'Edition evidence ' + item.edition,
        'Translation ' + item.translation + ' · Illustrations ' + item.illustrations + ' · Commentary ' + item.commentary,
        'Expected ' + item.bytes + ' bytes · Approved limit ' + budget + ' bytes',
        'SHA-256 ' + item.sha256,
        'Type ' + phrase + ' to confirm, or press Enter to cancel. '
      ].join('\n');
      check(current());
      if (await ask(question, stop) !== phrase) return null;
      check(current());
      approved = item;
      const confirmedAt = Date.now();
      const staged = await stager.stage(item, stop);
      const receipt = Object.freeze({
        schema: 'liferaft.private-book-consent/1', decision: 'stage-private-text',
        nonce, confirmedAt, reviewDigest: review.reviewDigest, binding: item.binding,
        id, jurisdiction, version: item.version, source: item.source, format: item.format,
        budget, bytes: staged.bytes, sha256: staged.sha256, digestMatched: staged.digestMatched,
        status: staged.status, shareable: false
      });
      return Object.freeze({ file: staged.file, receipt, receiptDigest: sha(JSON.stringify(receipt)) });
    } finally {
      busy = false;
    }
  };
}

module.exports = { ownerBookReview };
