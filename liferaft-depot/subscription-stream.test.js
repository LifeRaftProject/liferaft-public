'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { subscription } = require('./subscription-plan');
const { MAX_CHUNK } = require('./transfer');
const { verifyPrivateStage } = require('./subscription-stream');

const digest = data => createHash('sha256').update(data).digest('hex');
const target = { provider: 'file', edition: 'fiction.txt', language: 'en',
  region: 'fiction', directory: 'https://example.invalid/fiction/' };
const rights = { license: 'CC0-1.0', termsHash: digest('fictional terms') };
function item(data, revision) {
  return { ...target, ...rights, source: target.directory + target.edition,
    revision, version: 'v' + revision, download_bytes: data.length, indexBytes: 2,
    media_hash: digest(data), privateCopy: true, observedAt: 100, expiresAt: 500 };
}

function fixture(data = Buffer.from('abcd')) {
  const old = item(Buffer.from('old'), 1);
  const planner = subscription(target, { ...subscription(target).snapshot(), current: old });
  const policy = planner.configure({ ...rights, enabled: true, onlineAllowed: true, paused: false,
    cadenceMs: 3600000, maxBytes: data.length, reserveBytes: 3, timeoutMs: 300 }, 100).policy;
  const availableBytes = data.length + 5;
  const { pending, current } = planner.plan({ now: 100, online: true, availableBytes }, item(data, 2));
  assert.ok(pending);
  const controller = new AbortController();
  const reads = [];
  const reviewed = Object.freeze({ attempt: pending, policy });
  const callbacks = {
    approval: () => reviewed,
    clock: () => 101, online: () => true, availableBytes: () => availableBytes,
    signal: controller.signal,
    read: async (candidate, offset, limit, signal) => {
      assert.equal(candidate, pending.item);
      assert.equal(signal, controller.signal);
      reads.push([offset, limit]);
      return offset === data.length ? null : data.subarray(offset, offset + limit);
    }
  };
  async function run(changes = {}, attempt = pending) {
    try {
      return await verifyPrivateStage(planner, attempt, { ...callbacks, ...changes });
    } finally {
      assert.equal(planner.snapshot().current, current);
      assert.equal(current.media_hash, old.media_hash);
      assert.equal(planner.snapshot().guestPublish, false);
    }
  }
  return { run, reads, pending, callbacks, controller, planner };
}

test('exact budget, bounded reads and EOF produce only a pending proof', async () => {
  const f = fixture(Buffer.alloc(4 * MAX_CHUNK + 1, 65));
  const result = await f.run();
  assert.deepEqual(f.reads, [0, 1, 2, 3].map(i => [i * MAX_CHUNK, MAX_CHUNK])
    .concat([[4 * MAX_CHUNK, 1], [4 * MAX_CHUNK + 1, 1]]));
  assert.equal(result.proof.attempt, f.pending);
  assert.equal(f.planner.snapshot().pending, f.pending);
  assert.equal(result.active, false);
  assert.equal(result.guestPublish, false);
});

test('unapproved, replaced or expired attempts never start reading', async () => {
  const f = fixture();
  for (const [key, value] of Object.entries({ source: 'other', edition: 'other', license: 'other',
    termsHash: digest('changed'), privateCopy: false, download_bytes: 5, media_hash: digest('other') })) {
    const changed = { ...f.pending, item: { ...f.pending.item, [key]: value } };
    await assert.rejects(f.run({ approval: () => ({ ...f.callbacks.approval(), attempt: changed }) }), /approval/);
    await assert.rejects(f.run({}, changed), /attempt/);
  }
  await assert.rejects(f.run({ approval: () => true }), /approval/);
  await assert.rejects(f.run({ approval: () => ({ attempt: f.pending, policy: {} }) }), /approval/);
  await assert.rejects(f.run({ clock: () => f.pending.deadline }), /timeout/);
  await assert.rejects(f.run({ availableBytes: () => 8 }), /space/);
  await assert.rejects(f.run({ online: () => false }), /offline/);
  f.controller.abort();
  await assert.rejects(f.run(), /cancelled/);
  assert.equal(f.reads.length, 0);
});

test('planner rejects short, changed, oversized and trailing bytes', async () => {
  for (const [parts, error] of [
    [['abc'], /integrity/], [['abce'], /integrity/], [['abcde'], /chunk/],
    [['abcd', 'x'], /chunk/], [[''], /chunk/]
  ]) {
    const f = fixture();
    await assert.rejects(f.run({ read: () => parts.length ? Buffer.from(parts.shift()) : null }), error);
  }
});

test('cancellation or revoked approval during a pull prevents further reads', async () => {
  for (const cancel of [true, false]) {
    const f = fixture();
    let allowed = true;
    await assert.rejects(f.run({
      approval: () => allowed && f.callbacks.approval(),
      read: async (...args) => {
        const part = await f.callbacks.read(...args);
        if (cancel) f.controller.abort();
        else allowed = false;
        return part;
      }
    }), cancel ? /cancelled/ : /approval/);
    assert.equal(f.reads.length, 1);
  }
});

test('an in-flight attempt cannot survive a policy change or an expired EOF read', async () => {
  for (const pause of [true, false]) {
    const f = fixture();
    let now = 101;
    await assert.rejects(f.run({
      clock: () => now,
      read: async (...args) => {
        const part = await f.callbacks.read(...args);
        if (part === null) {
          if (pause) f.planner.configure({ ...f.planner.snapshot().policy, paused: true }, now);
          else now = f.pending.deadline;
        }
        return part;
      }
    }), pause ? /attempt/ : /timeout/);
    assert.deepEqual(f.reads, [[0, 4], [4, 1]]);
  }
});
