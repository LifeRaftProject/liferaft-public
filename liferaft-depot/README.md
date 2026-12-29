# Depot
Offline catalog verification and owner-approved package planning. See
../liferaft-shared/PLATFORM_CONTRACTS.md. Run node --test
liferaft-depot/catalog.test.js from the repository root.

The owner must approve each package, including dependencies. Depot plans
only packages marked redistributable in the catalog that match the product,
version and storage requirements. Selecting a package does not download or install it.

Before planning, compare each entry's `region`, `languages` and `category`
with what guests need. Check the publisher's coverage and date separately.
For each package you approve, including dependencies, put its `manifest.id`
in `approvedIds`. List the packages you want in `profile.packages`, then call
`select(catalog, profile, device, { approvedIds })`. The planner does not
filter by country or region.

A successful plan can omit optional packages. Compare `ids` with the approved
packages and check `skipped` for reasons. `bytes` totals the selected file
sizes and `downloadBytes` totals their download sizes. Check free space on
the target separately. For the [Full Hub preview](../liferaft-pi/README.md#prepare-regional-resources),
prepare local files separately. Depot does not populate the library.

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
