'use strict';

const { verifyPrivateStage } = require('./subscription-stream');

// Trusted callbacks pin a fresh symbol per immutable stage generation.
// Each read, including EOF, returns { stage, chunk }. The indexer processes
// tentative copies for one run and acknowledges that same run by reference.
// The caller owns cancellation, isolation and disposal of unfinished work.
async function verifyIndexedStage(planner, attempt, stage, {
  approval, clock, online, availableBytes, signal, read, index, reread
}) {
  if (typeof stage !== 'symbol' || read === reread) throw Error('stage-contract');
  const run = Object.freeze({ attempt, stage });
  let last = planner.snapshot().lastTime;
  function time() {
    const now = clock();
    if (!Number.isSafeInteger(now) || now < last) throw Error('clock');
    last = now;
    return now;
  }
  function reviewed() {
    const grant = approval();
    if (grant?.stage !== stage) throw Error('stage-changed');
    return grant;
  }
  const checks = { approval: reviewed, clock: time, online, availableBytes, signal };

  // Recheck at boundaries outside the adapter, including an awaited index call.
  function live() {
    const grant = reviewed();
    const state = planner.snapshot();
    const free = availableBytes();
    const now = time();
    if (signal.aborted || state.pending !== attempt || grant.attempt !== attempt ||
        grant.policy !== state.policy || online() !== true || now < state.lastTime ||
        now >= attempt.deadline) throw Error('interrupted');
    if (!Number.isSafeInteger(free) ||
        free < attempt.item.download_bytes + attempt.item.indexBytes + state.policy.reserveBytes)
      throw Error('space');
  }

  async function pull(reader, offset, limit) {
    const result = await reader(stage, offset, limit, signal);
    if (result?.stage !== stage) throw Error('stage-changed');
    const { chunk } = result;
    if (chunk === null) return null;
    // Snapshot bounded scratch bytes before hashing. A recycled reader buffer
    // must never change the index input after the planner accepts a chunk.
    if (!Buffer.isBuffer(chunk) || chunk.length > limit) throw Error('read-bound');
    return Buffer.from(chunk);
  }

  // The adapter requests the next offset only after planner.verify has
  // accepted the previous chunk. Keep at most one such chunk for indexing.
  let previous = null;
  const first = await verifyPrivateStage(planner, attempt, {
    ...checks,
    async read(item, offset, limit) {
      if (previous !== null) {
        if (await index(run, previous, signal) !== run) throw Error('index-changed');
        live();
      }
      previous = await pull(read, offset, limit);
      return previous;
    }
  });
  // Seal only after the planner has checked the exact length and digest.
  live();
  if (await index(run, null, signal) !== run) throw Error('index-changed');
  const final = await verifyPrivateStage(planner, attempt, {
    ...checks,
    read: (_, offset, limit) => pull(reread, offset, limit)
  });
  live();
  return Object.freeze({ stage, indexProof: first.proof, readbackProof: final.proof,
    active: false, guestPublish: false });
}

module.exports = { verifyIndexedStage };
