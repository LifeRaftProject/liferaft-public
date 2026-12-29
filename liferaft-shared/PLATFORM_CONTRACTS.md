# Platform contracts and integration checkpoint

Created by Robel.

The new contracts are additive and use schema version 1; existing Mini,
Pi and Command contracts remain unchanged. Consumers should opt in.
Capability telemetry, transfer status and AI state belong on authenticated
owner routes. Unknown measurements are null. No live endpoints are added.

- platform-capabilities: measured capability and resource limits.
- depot-catalog: signed JSON payload containing existing public manifests,
  priority, compatibility, rights, languages, source and transfer digests.
- depot-progress: transfer status; application must enforce monotonic byte
  counters, authorized transitions and received <= total.
- platform-content: supplemental regional, education and localization metadata.
- platform-service: optional service descriptor; no implicit activation.
- platform-ai-status: optional provider state; disabled by default.

A Depot entry's `source` can be a publisher name. The `source`, `license` and
`rights` fields record catalog claims. Check the original terms before sharing
a package and test the intended reader separately.

Depot readCatalog verifies exact JSON bytes and an Ed25519 signature against
an independently configured trusted key. The host must persist the highest
authorized revision and pass minimumRevision. select requires explicit owner
approval for all packages including dependencies; publisher-download and
private imports are separate future workflows. verifyPayload checks raw bytes
only. Consumers must also verify the package manifest and files through the
existing lrpack reader, stage within a separately enforced storage reserve,
activate atomically, and keep a known-good revision. No actual installation,
download or rollback is implemented in this branch yet.

Do not pass guest-supplied role or arbitrary document collections into the
local search helper. The caller must enforce access and select the visible
documents. It returns source snippets without inference. Model providers
and document indexing remain future work. The service registry is planned,
disabled and has no verified resource budgets.

## Handoff
- Baseline: first sanitized Git commit, local clone.
- C1: additive contracts and compatibility fixtures implemented.
- C2: signed catalog verification, planning and payload integrity implemented.
- C3: existing YAML tooling retained; eight safety-first presets selectable. Physical installation and signing remain open.
- C4: service registry and resource gate only.
- C5: deterministic local search plus inactive provider status only.
- C6: existing Command retained; deployment and sync improvements open.
- C7: independent website routes, no public release.
- C8: integration and hardware acceptance pending.

Agents A and B must coordinate on contracts before consuming them.
No private repository, physical hardware, downloads or live service changes.

## Additional independent work
- Depot raw transfer staging is implemented and simulated, not activation.
- Android Host (liferaft-server/android) is an uncompiled native prototype,
  isolated from the Pi, Mini and pocket agent directories. No APK available.
- Website Android readiness page is a planning interface, not a live installer.

Host-only deployment YAML v3 is additive and never sent to Mini firmware.
It wraps the unmodified v2 device setup profile with a fixed official
distribution source, stable version pin and requested content plan.
See liferaft-installer/DEPLOYMENT.md. Signed remote release selection/staging
is tested with synthetic artifacts; production trust and hardware acceptance
remain release gates.
