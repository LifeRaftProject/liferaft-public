# Select a manifest parser by request context

**Proposed decision.** Keep both existing formats unchanged. No new receiver capability, endpoint or permission is active.

## Why the identifier is ambiguous

A Command collection reply and a shared content package both say `liferaft.content-manifest/1`. The Command producer uses `profile` and file `bytes`. The shared package schema requires package identity, publisher, compatibility and file `size`. Its validator accepts additional fields. A package with conflicting `bytes` and `size` can still pass package validation.

| Expected input | Proposed reader behavior |
| --- | --- |
| Reply to an authorized Command manifest request | Verify the signed reply for that request, match the requested profile and apply the managed contract. Read file lengths from `bytes`. |
| Package opened through the package workflow | Apply package validation and existing trust checks. Read lengths from `size`. Extra managed fields carry no authority. |
| Unknown context, unexpected reply or failed validation | Stop. Keep the last known usable content. Never retry parsing under another contract. |

## Future migration gate

1. First qualify each supported receiver against unchanged v1 replies. Include empty filtered lists, missing files, stale requests and unsupported versions. A check-in or support for copying a collection alone establishes no new parser capability.
2. Only after qualification, define a distinct managed identifier such as `liferaft.managed-collection/2`. Use a separately specified authenticated exchange where both peers explicitly select the same format. Bind the selection to the signed request and response. Leave the legacy request, signed bytes and package schema untouched.
3. Continue v1 for peers without negotiation. Reject an unexpected selection during an explicit exchange. Disable new negotiations on rollback and let existing v1 clients continue unchanged.
4. Retain request expiry, device scope and connection filtering. Omit optional provenance by default. Disclosure requires separate administrator approval for that recipient, digest and metadata revision. No parser decision approves sharing, confirms guest visibility or recalls prior copies.

## Evidence

At public commit `1d0544eea8d34f5b8a589571ab8152890caa9f6e`, compare `liferaft-command/src/content.mjs` lines 148–150, `liferaft-command/server.mjs` lines 68–79 and `liferaft-command/docs/INTEGRATION.md` lines 12–14 and 46 with `liferaft-shared/schemas/content-manifest.json` lines 6–8 and 40–52 and `liferaft-shared/js/schema.js` lines 135–136.

From the repository root, run `node --test liferaft-command/tests/manifest-context.test.mjs`. This checks the producer and shared validator only. Receiver behavior and protocol negotiation remain untested.
