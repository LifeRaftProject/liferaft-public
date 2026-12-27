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
