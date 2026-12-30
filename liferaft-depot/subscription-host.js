'use strict';

// Trusted owner process only. Never deserialize host dependencies or grants.
const { createHash } = require('node:crypto');
const { openStore, settle } = require('./subscription-store');
const { subscription } = require('./subscription-plan');
const { MAX_CHUNK } = require('./transfer');

const MAX_RECEIPT = 512;
const MAX_LOCAL = 1024 * 1024;
const freeze = Object.freeze;
const encode = obj => Buffer.from(JSON.stringify(obj) + '\n');
const digest = data => createHash('sha256').update(data).digest('hex');
const whole = n => Number.isSafeInteger(n) && n >= 0;
function check(ok, reason) {
  if (!ok) throw Error(reason);
}

function envelope(id, confirmed, pending) {
  const bytes = encode({ schema: 'liferaft.owner-receipts/1', id, confirmed, pending });
  check(bytes.length <= MAX_RECEIPT, 'receipt-size');
  return bytes;
}

function readLedger(receipts, id) {
  const raw = receipts.read(id, MAX_RECEIPT);
  if (raw === null) return { confirmed: null, pending: null, raw: null };
  check(Buffer.isBuffer(raw) && raw.length <= MAX_RECEIPT, 'receipt-size');
  function pin(p) {
    if (p === null) return null;
    check(p && p.id === id && whole(p.revision) && p.revision > 0 &&
      typeof p.sha256 === 'string' && /^[0-9a-f]{64}$/.test(p.sha256), 'receipt');
    return freeze({ id, revision: p.revision, sha256: p.sha256 });
  }
  let decoded;
  try { decoded = JSON.parse(raw.toString('utf8')); } catch { throw Error('receipt'); }
  const confirmed = pin(decoded?.confirmed);
  const pending = pin(decoded?.pending);
  check((confirmed || pending) && (!pending || pending.revision === (confirmed?.revision ?? 0) + 1) &&
    envelope(id, confirmed, pending).equals(raw), 'receipt');
  return { confirmed, pending, raw: Buffer.from(raw) };
}

// Independent authenticated receipt transport. No metadata, paths or content.
function exchange(receipts, id, previous, confirmed, pending) {
  const next = envelope(id, confirmed, pending);
  check(receipts.compareExchange(id, previous.raw, Buffer.from(next)) === true, 'receipt-conflict');
  const actual = readLedger(receipts, id);
  check(actual.raw?.equals(next), 'receipt-uncertain');
  return actual;
}

function ownerHost({ root, selection, receipts, authorize, clock, online, availableBytes,
  verifyLocal, readStage, inspectStage }) {
  const target = subscription(selection).snapshot().target;
  const id = digest(encode(target));

  function guard(grant, action, signal) {
    let last = 0;
    return scope => {
      check(!signal?.aborted, 'cancelled');
      check(authorize(grant, freeze({ id, action, ...scope })) === true, 'owner-required');
      const now = clock();
      check(whole(now) && now > 0 && now >= last, 'clock');
      last = now;
      return now;
    };
  }

  function restore(grant) {
    const auth = guard(grant, 'restore');
    auth();
    const ledger = readLedger(receipts, id);
    check(!ledger.pending, 'reconciliation-required');
    const store = openStore(root, target, ledger.confirmed, verifyLocal);
    auth({ confirmed: ledger.confirmed });
    return freeze({ id, confirmed: ledger.confirmed, history: store.history, active: false, guestPublish: false });
  }

  // Recovery only acknowledges a private checkpoint, never resumes its policy.
  function recover(grant) {
    const auth = guard(grant, 'recover');
    auth();
    const ledger = readLedger(receipts, id);
    const { confirmed, pending } = ledger;
    check(pending, 'no-pending');
    auth({ confirmed, pending });
    settle(root, target, confirmed, pending);
    const { history } = openStore(root, target, pending, verifyLocal);
    auth({ confirmed, pending, history });
    exchange(receipts, id, ledger, pending, null);
    return freeze({ confirmed: pending, active: false, guestPublish: false });
  }

  // A single explicit decision. No timer, URL fetch or installation.
  async function checkpoint(grant, policy, observation, signal) {
    const auth = guard(grant, 'checkpoint', signal);
    auth();
    const ledger = readLedger(receipts, id);
    const { confirmed } = ledger;
    check(!ledger.pending, 'reconciliation-required');
    const store = openStore(root, target, confirmed, verifyLocal);
    const { planner, history } = store;
    const now = auth({ confirmed });
    const configured = planner.configure(policy, now);
    const scope = { confirmed, policy: configured.policy };
    let state = configured;
    if (configured.state === 'check-due')
      check(!history?.nextCheckAt || now >= history.nextCheckAt, 'not-due');
    if (configured.state === 'check-due' && observation !== undefined) {
      state = planner.plan({ now, online: online() === true, availableBytes: availableBytes() }, observation);
    }
    const attempt = state.pending;
    let finalCheck;
    if (attempt) {
      const { item, deadline } = attempt;
      scope.item = item;
      check(item.download_bytes <= MAX_LOCAL, 'local-limit');
      function live() {
        const time = auth(scope);
        check(time < deadline, 'timeout');
        check(online() === true, 'offline');
        const free = availableBytes();
        check(whole(free) && free >= item.download_bytes + item.indexBytes + configured.policy.reserveBytes, 'space');
        return time;
      }
      live();
      // A trusted bounded local reader, independent of the pin transport.
      let data;
      try { data = readStage(item, item.download_bytes); }
      catch { /* Retain the prior reference and record retry delay. */ }
      let proof;
      if (Buffer.isBuffer(data) && data.length === item.download_bytes) {
        const chunks = [];
        for (let i = 0; i < data.length; i += MAX_CHUNK) chunks.push(data.subarray(i, i + MAX_CHUNK));
        try { proof = await planner.verify(attempt, chunks); }
        catch { /* Record a failed check and preserve the previous copy. */ }
      }
      live();
      const report = proof ? inspectStage(item) : null;
      state = planner.finish(attempt, live(), report && { ...report, proof });
      if (state.state === 'current') finalCheck = live;
    }
    const pending = store.propose();
    const decision = { ...scope, pending, outcome: state.state };
    auth(decision);
    finalCheck?.();
    const reserved = exchange(receipts, id, ledger, confirmed, pending);
    auth(decision);
    finalCheck?.();
    const result = store.save(pending);
    check(result.state === 'settled', 'reconciliation-required');
    // Read the actual newly written slot and check local bytes before anchoring.
    const reopened = openStore(root, target, pending, verifyLocal);
    auth({ ...decision, history: reopened.history });
    finalCheck?.();
    exchange(receipts, id, reserved, pending, null);
    store.confirm(pending);
    return freeze({ confirmed: pending, outcome: state.state, active: false,
      guestPublish: false, nextCheckAt: state.nextCheckAt });
  }

  return freeze({ id, restore, recover, checkpoint });
}

module.exports = { ownerHost };
