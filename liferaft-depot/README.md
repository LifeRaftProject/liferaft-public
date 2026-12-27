# Depot
Offline catalog verification and owner-approved package planning. See
../liferaft-shared/PLATFORM_CONTRACTS.md. Run node --test
liferaft-depot/catalog.test.js from the repository root.
# Platform transfer checkpoint

The owner-only staging helper validates the signed catalog and revision,
owner approval, redistributable rights, byte budget, exact offset, chunk size,
and final SHA-256. It resumes partial files and promotes the verified raw
payload using a same-directory rename. A private revision file now rejects older catalogs and conflicting bytes at the same revision. Opening an approved newer catalog advances the high-water mark even if the payload is interrupted. The current installed package is unaffected. Use a separate application-private root per trusted publisher, with one serialized owner process per root. Preserve the revision file on restart and migration.

Set reserveBytes to protect space in the staging directory. The caller supplies availableBytes before subtracting that reserve. The helper checks both this budget and actual filesystem space. It only verifies and stores the outer payload. Verify inner manifests, installed space, file hashes and platform support separately before activation. Never serve the staging area to guests.

## Offline package review

review.js reads immutable LRPACK01 archives in that same private directory. Run node --test liferaft-depot/review.test.js from the repository root. The tests use ephemeral signing keys and synthetic files produced by the existing packer.

Use one private directory per catalog publisher and target. Keep all writers serialized. Supply a trusted catalog key, an independently pinned Map of publisher names to P-256 public KeyObjects, owner-approved IDs, a product profile and a device with its version, storage and usable byte budget. The review function returns the exact selection, origin, language, region, license, dates, byte counts and hashes. Optional entries omitted from the plan require a revised selection. This path requires signed inner manifests.

Present the result before accepting an approval. Supply the returned approval digest and the expected current digest (null on first use) to commit. These are consistency checks, never authentication. The caller must enforce owner permissions. A commit repeats validation before replacing reviewed.json. Only the last approved selection can be restored with rollback true, subject to the same checks and current trust floor. Retain the signed catalog, profile and approved archives to repeat review. Ignore .pending files after interruption.

This is a review record only. It does not extract or serve files, check content quality, approve regional rights, replace an installed library or provide hardware power-loss guarantees. Never use a record alone as permission to serve content.

## Approved guide reader

In a serialized private owner process, call readGuide(root, request, {packageId, itemId, language, today}) with the same trusted request used for review. Supply a confirmed local YYYY-MM-DD date. The active selection must match and both the index and language-specific guide must be signed archive members of at most 512 KiB each. The reader checks package and version, reference hashes, language, license and review dates. It returns metadata only for expired content, unknown expiry or an uncertain clock. Read text as data. Do not render untrusted markup or follow embedded links automatically.

This preview reads two JSON documents without extracting files. No device activation, automatic updates or public serving are included. Rechecking archives on each read favors correctness over throughput. Measure on target storage before deployment.
