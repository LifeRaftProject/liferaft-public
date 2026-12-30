# Private update planning

Updates start off. The owner chooses one edition, language, region, provider
and source directory per subscription. The planner keeps the previous private
copy through failures. Changed terms require a fresh owner decision. A plan
never shares content with guests.

This is a standalone owner-process contract. It has no scheduler, network client,
settings screen or reader switch. Command's local folder timer checks local files.
It does not update internet subscriptions.

## Owner host contract

1. Use `subscription(target)` with reviewed, normalized data only. Pin the exact
   provider, edition, language, coarse region and trusted HTTPS directory.
   Never pass raw search terms, addresses, secrets or executable objects.
   The host must verify provider authority, allowed origins and source metadata.
   Directory matching alone does not authorize a connection.
2. After authenticated owner approval, call `configure(policy, now)`. Supply
   explicit enabled, onlineAllowed and paused booleans, cadenceMs (one hour
   through 90 days), positive maxBytes and reserveBytes, timeoutMs (at most
   one day), reviewed license and exact termsHash. The supported identifiers
   are CC0-1.0, CC-BY-4.0, CC-BY-SA-4.0 and ODbL-1.0. Check applicability,
   attribution and private copying rights for each exact edition separately.
   Reconfiguration cancels any outstanding attempt.
3. Serialize calls per subscription. Use nondecreasing UTC milliseconds.
   At nextCheckAt call `plan({now, online, availableBytes})`. For check-due,
   supply a fresh trusted observation as the second argument or null for
   failure. The host supplies a monotonic revision, immutable version, source,
   download_bytes, SHA-256 media_hash, indexBytes for all extra workspace,
   license, SHA-256 termsHash, privateCopy, observedAt and expiresAt.
   Available space must exclude the retained copy and other reservations.
   Hold space through completion. Offline checks retry in five minutes.
   Failures back off exponentially from five minutes up to the cadence.
   A null nextCheckAt needs an owner decision. Recheck on loss of connectivity,
   changed evidence or cancellation during staging.
4. Only stage-private yields a pending attempt. Enforce its deadline, byte
   limits and cancellation at the source. Keep staging private and immutable.
   Call `await verify(pending, chunks)` on bounded staged buffers. After
   separate format validation and successful local indexing, pass the returned
   proof, indexedDigest, readbackDigest and rechecked currentTermsHash, license
   and privateCopy to `finish(pending, now, result)`. The two digests identify
   the exact payload the trusted reader indexed and independently reread.
   On failure pass null for the still-active attempt. Discard stale results.
   Cancel outstanding I/O and clean up abandoned stages in the host.
5. Store `snapshot()` privately as liferaft.private-subscription/1. Commit the
   new reference atomically before changing readers. Restore only from
   authenticated rollback-protected storage after checking local integrity.
   `subscription(target, checkpoint)` restores the previous good reference
   and clock floor with updates off. Serialized approvals and pending attempts
   do not resume. The host owns durable scheduling and consent renewal.

## Source limits

The Kiwix adapter checks the dated ZIM acquisition link and matching checksum.
PMTiles and selected PDF or TXT files require exact filenames and independently
authenticated release evidence. The host must bind language and region to the
reviewed edition. Missing tags cannot be guessed. Kolibri channel metadata
alone remains blocked until an exact package contract exists.

The signed Depot transfer store still requires its own trusted catalog and
approved IDs. A subscription cannot substitute for either. Run
`node --test liferaft-depot/subscription-plan.test.js` for synthetic decisions
and local transfer readback. The index receipt is simulated. No real archive,
course reader, connectivity or publication is exercised.

## Reviewing one subscription

Call `review(now)` on the private planner with trusted UTC milliseconds.
This reads the last decision without starting a check or changing the clock.
Use the selected subscription for context. Different selections can have
the same provider and edition.

- Show `privateVersion` as the retained private reference. Installation,
  reader availability and guest access are separate checks.
- Show `sourceVersion` only alongside `sourceObservedAt`. A match is as of
  that observation. A first candidate or newer revision still needs local
  verification. The version label alone does not order editions.
- For `due`, request a fresh check through the owner process. For
  `check-failed`, keep the private copy and review the retry time. For
  `unknown`, inspect the last planner decision in `state`. A restored
  planner starts off. An elapsed stage deadline invalidates the comparison
  even before the next planning call records the timeout.
- Use `nextCheckAt` for the planned check or retry and `stageDeadline` for
  the pending attempt. Neither field proves a check ran. The retained
  observation time describes that copy's metadata. There is no durable
  last-attempt timestamp.
