# Private local acquisition

The owner host can use this adapter for one reviewed local transfer. Nothing
starts on import. No provider connection, scheduler, reader or guest route is
included. The transfer guard and provider registry must be present.

## Select an exact artifact

Construct `acquisition(options)` in a trusted owner process. Never accept
options, callbacks, approvals or revocation signals from catalog input.

- Supply a pre-existing absolute private root with trusted ancestors, owned by
  the process user and mode 0700. Keep it outside indexed or served directories.
  Serialize writers across processes. The adapter locks one digest in process.
- Supply signed catalogBytes, signature, trustedKey and a trusted minimumRevision.
  The signed entry must permit redistribution and use disk storage.
- Supply one normalized-input row from [the provider registry](PROVIDERS.md).
  Kiwix and Protomaps are supported for review. The exact SHA-256 and byte count
  must name the same bytes in both records. A signed wrapper around different
  bytes cannot be paired with a raw ZIM or PMTiles listing.
- The independently reviewed object review contains id, language, privateCopy
  set to true, termsHash, expiresAt in UTC milliseconds, positive reserveBytes,
  maxBytes up to 64 MiB, catalog and card. The last two are lowercase SHA-256
  over the exact signed catalog bytes and UTF-8 JSON.stringify(normalize(row))
  respectively. Check provider identity, edition, provenance, rights and
  current terms separately. Matching metadata never grants permission.

## Host responsibilities

Supply a fresh opaque grant and its single-use AbortSignal as revoked. Abort
it permanently on cancellation, session loss or rights withdrawal, even if
permission later returns. Signal identity is checked in process. The host
must reject replay across restarts and must never wrap an old grant in a
fresh signal. Supply a synchronous authorize(grant, scope, action) returning
literal true only for the exact live approval. Check all scope fields.
The acquisition actions are open, source, append, finish and receipt.
Discard requires its own separate approval for the discard action.

Supply clock and availableBytes callbacks. Use a trusted nondecreasing UTC
clock and free space excluding other reservations and prior working copies.
Reserve remaining bytes, installed workspace and headroom in the host.
Free space checks alone cannot reserve disk. A 15-minute ceiling and the
earlier grant expiry bound the attempt. Synchronous operations cannot be
preempted. The host must enforce reader deadlines and cancellation.

Supply readRange(scope, offset, length, signal) for the already reviewed
immutable local source. Return an object with the exact offset and data
Buffer, synchronously or by promise. Honor length and the abort signal.
Each read requests at most 256 KiB. A late response after cancellation is
ignored. No credential, URI or search query is passed to this callback.

## Owner actions

Call run once. Use status for progress and cancel to stop before promotion.
A full byte count still requires the checksum. A verified-private result
describes a private archive only. Validate its format and obtain separate
permission before any further use.

| Status or reason | Owner action |
| --- | --- |
| cancelled, expired or revoked | Review again. A fresh attempt checks the retained offset and verifies the whole file. |
| space | Free space for the remaining bytes, workspace and reserve before retrying. |
| busy | Wait for the other attempt to finish and review again. |
| integrity | Keep the prior good archive. Recheck the source and explicitly approve discard of the damaged partial file before retrying. |
| held after rename | Check private storage with a fresh approval. No success receipt was issued. |

Use discard on a new separately approved attempt to remove a partial file.
The verified archive is never deleted by discard. A late cancellation cannot
recall committed bytes. Local checks cannot order an external revocation
atomically with filesystem operations. No durable consent or publication
receipt is written here.

Run `node --test liferaft-depot/owner-acquisition.test.js` with Node 24.
Tests use generated local data and fictional host decisions.
