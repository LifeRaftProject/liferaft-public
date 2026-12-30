'use strict';
// Local review only. bytes is additional space required; null means unknown.
function wizard(rows, free) {
  if (!Array.isArray(rows)) throw new TypeError('rows must be an array');
  if (!Number.isSafeInteger(free) || free < 0) {
    throw new TypeError('free must be a nonnegative safe integer');
  }

  const ids = new Set();
  const steps = { apps: 0, maps: 0, content: 0 };
  let known = 0;
  let unknown = 0;

  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id ||
        ids.has(row.id)) throw new TypeError('invalid or duplicate id');
    ids.add(row.id);
    if (typeof row.lastGood !== 'boolean' || typeof row.step !== 'string' || !Object.hasOwn(steps, row.step)) throw new TypeError('invalid step');
    if (!['planned', 'downloading', 'failed', 'ready'].includes(row.status)) {
      throw new TypeError('invalid status');
    }
    if (row.bytes !== null &&
        (!Number.isSafeInteger(row.bytes) || row.bytes < 0)) {
      throw new TypeError('invalid bytes');
    }
    steps[row.step]++;
    if (row.bytes === null) unknown++;
    else {
      known += row.bytes;
      if (!Number.isSafeInteger(known)) throw new RangeError('unsafe total');
    }
  }

  return {
    steps,
    overBudget: known > free,
    reviewRequired: true,
    knownLowerBound: known,
    unknownCount: unknown,
    room: unknown ? null : Math.max(0, free - known),
    shortfall: unknown ? null : Math.max(0, known - free),
    actions: { review: 'manual only', download: 'manual only' },
    rows: rows.map(({ id, step, bytes, status, lastGood }) => ({
      id, step, bytes, status,
      failed: status === 'failed',
      lastGood: lastGood === true
    }))
  };
}
module.exports = { wizard };
