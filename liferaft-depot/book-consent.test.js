'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, createHash, sign } = require('node:crypto');
const { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { ownerBookReview } = require('./book-consent');

// Ephemeral test keys and an invented edition. No network operation.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const sha = x => createHash('sha256').update(x).digest('hex');
const id = 987654321;
const content = Buffer.from('*** START OF THE PROJECT GUTENBERG EBOOK 987654321 ***\n' +
  'Only a synthetic test.\n*** END OF THE PROJECT GUTENBERG EBOOK 987654321 ***');
const url = 'https://gutenberg.pglaf.org/cache/epub/' + id + '/pg' + id + '.txt';
function envelope(fields = {}) {
  const doc = {
    schema: 'liferaft.book-private-review/1', provider: 'gutenberg', id, title: 'Fictional Study',
    source: url, version: 'fixture1', format: 'txt', etag: '"synthetic"', bytes: content.length,
    sha256: sha(content), jurisdiction: 'US', reviewedAt: Date.now() - 60000, expires: Date.now() + 60000,
    disposition: 'public-domain', access: 'unrestricted', drm: 'none', loan: false, privateCopy: true,
    machineAccess: true, edition: sha('edition'), translation: 'absent', illustrations: 'absent',
    commentary: sha('commentary'), mirrorPolicy: sha('policy'), ...fields
  };
  const bytes = Buffer.from(JSON.stringify(doc));
  return { bytes, signature: sign(null, bytes, privateKey) };
}

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'book-choice-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const state = { root, session: {}, prompts: 0, requests: 0, decide: response => response };
  const request = ownerBookReview({
    root, jurisdiction: 'US', trustedKey: publicKey,
    currentGrant: () => ({ session: state.session, reviewDigest: state.current }),
    ask: async question => {
      state.prompts++;
      assert.match(question, /Fictional Study/);
      assert.match(question, /Public domain reviewed for US/);
      assert.ok(question.includes(sha(content)));
      assert.ok(question.includes('Approved limit ' + content.length));
      return state.decide(question.match(/Type (STAGE \d+ [a-f0-9]{16}) to confirm/)[1]);
    },
    transport: async (source, options) => {
      state.requests++;
      assert.equal(source, url);
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      return { url: source, status: 200, redirected: false,
        headers: new Headers({ 'content-type': 'text/plain', etag: '"synthetic"', 'content-length': String(content.length) }),
        body: (async function* () {
          yield content;
          if (state.withdraw) state.current = null;
        })() };
    }
  });
  state.run = (proof = envelope()) => {
    state.current = sha(proof.bytes);
    return request(id, content.length, proof);
  };
  return state;
}

test('real private stage and frozen receipt are bound to signed exact bytes', async t => {
  const state = fixture(t);
  const proof = envelope();
  const { file, receipt, receiptDigest } = await state.run(proof);
  assert.equal(state.requests, 1);
  assert.ok(Object.isFrozen(receipt));
  assert.throws(() => { receipt.shareable = true; });
  assert.equal(sha(JSON.stringify(receipt)), receiptDigest);
  assert.equal(receipt.reviewDigest, sha(proof.bytes));
  assert.equal(receipt.sha256, sha(content));
  assert.equal(receipt.digestMatched, true);
  assert.equal(receipt.status, 'private-staged');
  assert.equal(receipt.shareable, false);
  assert.deepEqual(readFileSync(file), content);
});

test('a note, forged review, unrelated signer or signed unsafe edition fails before prompting', async t => {
  const state = fixture(t);
  const wrong = envelope();
  wrong.signature = sign(null, wrong.bytes, generateKeyPairSync('ed25519').privateKey);
  const changed = envelope();
  changed.bytes[5] ^= 1;
  for (const record of [wrong, changed, { bytes: Buffer.from('approved'), signature: Buffer.alloc(64) },
    envelope({ copyright: false }), envelope({ disposition: 'unknown' }), envelope({ loan: true }),
    envelope({ source: url.replace('gutenberg.pglaf.org', 'www.gutenberg.org') }),
    envelope({ source: url.replace('gutenberg.pglaf.org', 'other.invalid') }),
    envelope({ translation: 'unknown' }), envelope({ sha256: null }), envelope({ drm: 'unknown' }),
    envelope({ title: 'Control\u001b' }), envelope({ expires: 1 }), envelope({ reviewedAt: Date.now() + 600000 })]) {
    await assert.rejects(state.run(record));
  }
  assert.equal(state.prompts, 0);
  assert.equal(state.requests, 0);
});

test('cancel and replay of an earlier confirmation never transfer', async t => {
  const state = fixture(t);
  const proof = envelope();
  let previous;
  state.decide = phrase => { previous = phrase; return ''; };
  assert.equal(await state.run(proof), null);
  state.decide = () => previous;
  assert.equal(await state.run(proof), null);
  assert.equal(state.requests, 0);
  assert.deepEqual(readdirSync(state.root), []);
});

test('session replacement and review withdrawal before confirmation block acquisition', async t => {
  const state = fixture(t);
  state.decide = phrase => { state.session = {}; return phrase; };
  await assert.rejects(state.run());
  state.decide = phrase => { state.current = null; return phrase; };
  await assert.rejects(state.run());
  assert.equal(state.requests, 0);
});

test('revocation during a stream leaves no stage or successful receipt', async t => {
  const state = fixture(t);
  state.withdraw = true;
  await assert.rejects(state.run());
  assert.equal(state.requests, 1);
  assert.deepEqual(readdirSync(state.root), []);
});
