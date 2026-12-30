# Private subscription checkpoints

This local Node module saves one [subscription planner](SUBSCRIPTIONS.md)
per dedicated directory. No scheduler, reader switch, network access or
guest publication runs here. Every restart starts disabled, including after
a previously approved online policy.

## Trust and storage

Use a trusted local POSIX filesystem with directory fsync, atomic same-directory
rename and cooperating writers. Provision an empty owner-only directory
(mode 0700) with trusted, stable ancestors. Pass the absolute real path.
Keep it outside served, imported and shared folders. Each resource uses two
alternating 0600 slots of at most 8192 bytes each and at most one temporary
file of the same bound. Limit the number of resources in the owner host.

The fixed-order UTF-8 JSON record has one final LF. It contains the schema,
resource ID, revision, previous digest, disabled flags, policy history,
clock floor, retry count, next planned check and previous completed item
reference. The resource ID hashes the planner's canonical target. Supply
that target separately on restart. Use reviewed public edition/version
identifiers only. Never put credentials, queries, addresses or personal
preferences in identifiers. This store omits source URLs, free-form catalog
text, pending work and proofs. Hashes provide no confidentiality.

## Owner integration

1. Keep the confirmed receipt and any pending operation receipt in independent,
   authenticated rollback-protected owner storage. A receipt binds id, revision
   and sha256. Never infer trust by choosing the newest file in this directory.
2. Call `openStore(root, target, trustedPin, verifyLocal)`. Use null only for
   first enrollment. An existing completed reference requires a synchronous
   verifyLocal callback that returns true only after independent verification
   of the retained local item and index. On any error keep updates disabled.
   Never silently create a replacement or roll back to an older pin.
3. Inspect history for the previously approved policy, failures and nextCheckAt.
   Pending attempts never resume. Respect future retry times before a new
   check. Require fresh authenticated approval before configuring planner.
   The host owns the clock, consent and enforcement of scheduling.
4. Serialize planner operations. Call `propose()` and durably register that
   pending receipt separately against the current confirmed revision before
   calling `save(proposal)`. A changed proposal requires a new decision.
   Save checks both slots under an exclusive directory lock, syncs the temp
   file, renames, syncs the parent and reads back the exact bytes.
5. On settled, atomically advance the independent confirmed pin from the
   previous receipt to the candidate using compare-and-swap. Then call
   `confirm(anchoredPin)` on the same handle. Another save is blocked until
   confirmation. Retain the prior working payload until settlement completes.
   Only the owner host can perform that external transaction.

## Interrupted writes

A failure before rename throws. Keep the confirmed receipt. After rename,
uncertain means the new slot may exist. Do not activate or retry blindly.
Stop the writer and call `settle(root, target, trustedPin, operationPin)`
with the independently retained proposal. This checks the exact predecessor,
candidate and record and repeats directory sync. Advance the external pin
only after settlement. Reopen disabled and verify local bytes before use.
The previous confirmed slot remains readable during uncertainty. If evidence
is missing or inconsistent, keep the original pin and require offline review.

Never steal a lock or remove an abandoned temporary file automatically.
Check that all writers have stopped before manual recovery. The module
does not defend against a hostile same-user process replacing directories,
provide a trusted external pin store or qualify crash behavior on hardware.

Run `node --test liferaft-depot/subscription-store.test.js` from the project root.
