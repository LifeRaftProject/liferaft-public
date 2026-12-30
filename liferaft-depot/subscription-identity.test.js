'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { subscription } = require('./subscription-plan');
const { verifyIndexedStage } = require('./subscription-identity');

const digest = data => createHash('sha256').update(data).digest('hex');
const target = { provider: 'file', edition: 'fiction.txt', language: 'en',
  region: 'fiction', directory: 'https://example.invalid/fiction/' };
const rights = { license: 'CC0-1.0', termsHash: digest('fictional terms') };
function item(data, revision) {
  return { ...target, ...rights, source: target.directory + target.edition,
    revision, version: 'v' + revision, download_bytes: data.length, indexBytes: 2,
    media_hash: digest(data), privateCopy: true, observedAt: 100, expiresAt: 500 };
}

function fixture() {
  const data = Buffer.from('aa\nb\nc');
  const old = item(Buffer.from('previous'), 1);
  const planner = subscription(target, { ...subscription(target).snapshot(), current: old });
  const policy = planner.configure({ ...rights, enabled: true, onlineAllowed: true, paused: false,
    cadenceMs: 3600000, maxBytes: data.length, reserveBytes: 3, timeoutMs: 300 }, 100).policy;
  const { pending, current } = planner.plan({ now: 100, online: true, availableBytes: 11 }, item(data, 2));
  const stage = Symbol('edition');
  const controller = new AbortController();
  const grant = Object.freeze({ stage, attempt: pending, policy });
  const lines = [0], reads = [], rereads = [];
  let offset = 0, sealed = false;
  function reader(bytes, log, stride) {
    return async (identity, at, limit, signal) => {
      assert.equal(identity, stage);
      assert.equal(signal, controller.signal);
      log.push(at);
      return { stage, chunk: at === bytes.length ? null : bytes.subarray(at, at + Math.min(limit, stride)) };
    };
  }
  const options = {
    signal: controller.signal, clock: () => 101, availableBytes: () => 11, online: () => true,
    approval: () => grant, read: reader(data, reads, 2), reread: reader(data, rereads, 3),
    async index(run, chunk) {
      assert.equal(run.attempt, pending);
      assert.equal(run.stage, stage);
      if (chunk === null) sealed = true;
      else {
        for (const byte of chunk) {
          offset++;
          if (byte === 10) lines.push(offset);
        }
        chunk.fill(0); // A scratch copy cannot modify the original.
      }
      return run;
    }
  };
  async function verify(overrides = {}) {
    try {
      return await verifyIndexedStage(planner, pending, stage, { ...options, ...overrides });
    } finally {
      assert.equal(planner.snapshot().current, current);
      assert.equal(current.media_hash, old.media_hash);
      assert.equal(planner.snapshot().guestPublish, false);
    }
  }
  return { verify, stage, planner, pending, options, controller, reads, rereads, lines, sealed: () => sealed };
}

test('line offsets span chunks and a second pass verifies the same generation from zero', async () => {
  const f = fixture();
  const result = await f.verify();
  assert.deepEqual(f.lines, [0, 3, 5]);
  assert.ok(f.sealed());
  assert.deepEqual(f.reads, [0, 2, 4, 6]);
  assert.deepEqual(f.rereads, [0, 3, 6]);
  assert.equal(result.stage, f.stage);
  assert.equal(result.indexProof.attempt, f.pending);
  assert.equal(result.readbackProof.attempt, f.pending);
  assert.notEqual(result.indexProof, result.readbackProof);
  assert.equal(f.planner.snapshot().pending, f.pending);
  assert.equal(result.active || result.guestPublish, false);
});

test('same bytes under a different identity fail on either pass, including EOF', async () => {
  for (const step of ['read', 'reread']) for (const atEnd of [false, true]) {
    const f = fixture();
    await assert.rejects(f.verify({ [step]: async (...args) => {
      const part = await f.options[step](...args);
      if ((part.chunk === null) === atEnd) part.stage = Symbol('edition');
      return part;
    }}), /stage-changed/);
    if (step === 'read') assert.equal(f.sealed(), false);
  }
});

test('wrong digest cannot seal an index or produce final proof', async () => {
  for (const step of ['read', 'reread']) {
    const f = fixture();
    await assert.rejects(f.verify({ [step]: async (...args) => {
      const part = await f.options[step](...args);
      if (args[1] === 0) part.chunk = Buffer.alloc(part.chunk.length);
      return part;
    }}), /integrity/);
    assert.equal(f.sealed(), step === 'reread');
  }
});

test('index receipts cannot be substituted even for matching metadata', async () => {
  const f = fixture();
  await assert.rejects(f.verify({ index: (run, chunk) => chunk ? run : { ...run } }), /index-changed/);
  assert.deepEqual(f.rereads, []);
  await assert.rejects(f.verify({ reread: f.options.read }), /stage-contract/);
});

test('replacement, revoked approval, cancellation or stale policy during indexing stops the next pull', async () => {
  for (const mode of ['replace', 'revoke', 'cancel', 'pause', 'timeout']) {
    const f = fixture();
    let grant = f.options.approval(), now = 101;
    await assert.rejects(f.verify({ approval: () => grant, clock: () => now,
      async index(run) {
        if (mode === 'replace') grant = { ...grant, stage: Symbol('edition') };
        if (mode === 'revoke') grant = null;
        if (mode === 'cancel') f.controller.abort();
        if (mode === 'pause') f.planner.configure({ ...grant.policy, paused: true }, now);
        if (mode === 'timeout') now = f.pending.deadline;
        return run;
      }
    }), /stage-changed|interrupted/);
    assert.deepEqual(f.reads, [0]);
    assert.deepEqual(f.rereads, []);
  }
});

test('a recycled reader buffer cannot change the bytes handed to the indexer', async () => {
  const f = fixture();
  let scratch, checks = 0;
  const result = await f.verify({
    async read(...args) {
      const part = await f.options.read(...args);
      scratch = part.chunk && Buffer.from(part.chunk);
      checks = 0;
      return { stage: part.stage, chunk: scratch };
    },
    approval() {
      if (scratch && ++checks === 2) scratch.fill(0);
      return f.options.approval();
    }
  });
  assert.equal(result.stage, f.stage);
  assert.deepEqual(f.lines, [0, 3, 5]);
});

test('an overlong response is refused before the index sees it', async () => {
  const f = fixture();
  await assert.rejects(f.verify({ read: (stage, at, limit) =>
    ({ stage, chunk: Buffer.alloc(limit + 1) }) }), /read-bound/);
  assert.deepEqual(f.lines, [0]);
  assert.equal(f.sealed(), false);
});
