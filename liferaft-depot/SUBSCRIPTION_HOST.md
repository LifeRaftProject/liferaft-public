# Private owner checkpoint adapter

This module joins the [planner](SUBSCRIPTIONS.md) and the corrected
[store](SUBSCRIPTION_STORE.md) for one owner operation. It never downloads
a file, schedules another check, starts a reader or shares content. A
confirmed receipt describes private local state only.

## Owner integration

Construct `ownerHost` inside the trusted owner process with a dedicated
root and reviewed selection. Supply only trusted synchronous dependencies.
Serialize operations per resource. Never populate dependencies or grants
from catalog input. Require a separately authenticated owner session and
fresh explicit approval for each checkpoint and recovery.

* authorize(grant, scope) must check the live owner session, expiry, current
  resource access and requested action at every call. The first check gates
  access to local state. Subsequent checks add the confirmed revision, exact
  policy, selected item when staging, proposed receipt and outcome. Require
  exact approval for that decision before reservation. Recheck the retained
  history before completing a recovery. Invalidate stale or replayed grants.
* clock returns trusted UTC milliseconds. online returns current permission
  and connectivity. availableBytes returns usable private space excluding
  retained copies and competing reservations. Reserve the payload, index
  workspace and headroom in the host. Repeated observations cannot reserve
  space against another writer.
* readStage(item, limit) supplies an already private immutable local Buffer.
  Respect the limit before allocating. This adapter accepts up to 1 MiB for
  local qualification. It cannot transfer a full regional archive.
  inspectStage(item) independently checks format, indexing, readback and
  current rights using the planner finish contract. verifyLocal(item) must
  independently confirm the exact stored item and index on reopen.
  Keep the prior working copy until the external receipt is confirmed.

Call `checkpoint(grant, policy, observation, signal)` with a reviewed policy.
Omit observation for policy-only changes. Supply null for a failed observation
or a trusted normalized item to check a local stage. Aborts are cooperative
between synchronous operations. No pending transfer resumes on restart.
Fresh authorization starts a new planner. A future check time blocks an
early enabled check. This is not a persistent automated retry loop.

## Receipt transport

Use an independent authenticated, rollback-protected ledger. The receipt
transport sees only the target hash and canonical receipt envelopes up to
512 bytes. It must never handle payloads or owner credentials.

1. read(id, limit) returns exact bytes or null for known first enrollment.
   Bound the read before allocation. Throw on outages or unknown state.
2. compareExchange(id, prior, replacement) atomically compares exact prior
   bytes, including null for first use. Return true only after durable
   replacement. Reject conflicting writers. The adapter rereads each write.
3. A pending entry reserves the exact proposal before the slot changes.
   The confirmed pin advances only after directory settlement, readback
   and another authority check. On any ambiguous result stop the operation.

Call `restore(grant)` after a restart. It reports disabled history and rejects
an unresolved reservation. Use fresh approval and `recover(grant)` to settle
the exact pending proposal. A missing, corrupt or mismatched slot requires
offline review. Never guess the newest revision or clear a reservation
automatically. If the final exchange succeeded before an interruption,
restore will already show the confirmed revision.

Run `node --test liferaft-depot/subscription-host.test.js` with Node 24.
The disposable SQLite ledger tests process exits and durable local writes.
It does not implement independent rollback protection. Owner grants, reader
reports, clocks and space reports are fictional. Real authentication,
transport, disk reservation and power-loss behavior remain unqualified.
