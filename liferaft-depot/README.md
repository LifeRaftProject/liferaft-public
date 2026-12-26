# Depot
Offline catalog verification and owner-approved package planning. See
../liferaft-shared/PLATFORM_CONTRACTS.md. Run node --test
liferaft-depot/catalog.test.js from the repository root.
# Platform transfer checkpoint

The owner-only staging helper validates the signed catalog and revision,
owner approval, redistributable rights, byte budget, exact offset, chunk size,
and final SHA-256. It resumes partial files and promotes the verified raw
payload using a same-directory rename. Four synthetic tests cover interrupted
transfer, corruption, approval, budget, and tampering.

This is a filesystem helper, not an exposed endpoint. The caller must serialize
sessions by hash in an app-private directory, enforce actual free space and
storage reserves, persist catalog revision, validate inner lrpack manifest and
file hashes, authorize serving, and handle atomic activation/rollback and
priority-aware removal. No extraction or guest serving is implemented here.
