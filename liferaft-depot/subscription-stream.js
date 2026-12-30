'use strict';

const { MAX_CHUNK } = require('./transfer');

// Trusted owner-process callbacks. approval must return the exact frozen
// attempt and policy previously reviewed by the owner. read pulls from one immutable
// private stage, honors the signal and returns null only at EOF. The caller
// owns the stage lifetime. No finish, replacement or publication here.
async function verifyPrivateStage(planner, attempt, {
  approval, clock, online, availableBytes, read, signal
}) {
  let last = planner.snapshot().lastTime;
  function guard() {
    const { pending, policy, lastTime } = planner.snapshot();
    if (!attempt || pending !== attempt) throw Error('attempt');
    if (signal.aborted) throw Error('cancelled');
    const approved = approval();
    if (approved?.attempt !== attempt || approved.policy !== policy) throw Error('approval');
    if (online() !== true) throw Error('offline');
    const now = clock();
    if (!Number.isSafeInteger(now) || now < last || now < lastTime) throw Error('clock');
    if (now >= attempt.deadline) throw Error('timeout');
    last = now;
    const { download_bytes, indexBytes } = attempt.item;
    const free = availableBytes();
    // Use the host's conservative free-space rule even for a private stage.
    if (!Number.isSafeInteger(free) || free < download_bytes + indexBytes + policy.reserveBytes)
      throw Error('space');
    if (signal.aborted) throw Error('cancelled');
    if (planner.snapshot().pending !== attempt) throw Error('attempt');
  }

  async function* chunks() {
    let offset = 0;
    for (;;) {
      guard();
      // Probe for trailing bytes at the declared boundary, never silently clip.
      const remaining = attempt.item.download_bytes - offset;
      const limit = remaining === 0 ? 1 : Math.min(MAX_CHUNK, remaining);
      const part = await read(attempt.item, offset, limit, signal);
      guard();
      if (part === null) return;
      yield part;
      // The planner accepts the chunk before requesting another one.
      offset += part.length;
    }
  }

  guard();
  const proof = await planner.verify(attempt, chunks());
  guard();
  return Object.freeze({ proof, active: false, guestPublish: false });
}

module.exports = { verifyPrivateStage };
