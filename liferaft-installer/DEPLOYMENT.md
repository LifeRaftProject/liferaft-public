# Native YAML deployment and signed release distribution

The Life Raft deployment descriptor v3 is a **host-side** configuration,
not ESPHome YAML and not a device setup file. A v3 descriptor includes a
fixed official distribution source, stable version or latest, device and
password-reference settings, plus a requested content preset and language
plan. It is converted independently to the current v2 first-boot profile.
No firmware changes are required. The supported syntax is intentionally
restricted, and a profile cannot contain an actual secret or arbitrary URL.

## Local deployment workflow

Before you start, check that the release provides the approved Windows installer ZIP for this workflow. A Windows Desktop ZIP alone does not confirm that the installer is included.

1. Generate a v3 profile at the website /deploy page or from the shared JS.
2. Download the approved signed-release Windows installer ZIP, verify its
   SHA-256 against the signed index, extract it and drag the profile onto
   `Deploy Life Raft.cmd`. To prepare only, run `node deploy.js PROFILE --prepare-only`
   from the installer source directory. This stops after step 3 without opening
   the local installer in step 4.
3. Explicitly authorize the download. The launcher verifies a pinned
   production public key, signed index, monotonic index revision, exact
   stable version, signed firmware manifest and every firmware file digest.
4. The existing local installer identifies the chip and flash, backs up
   and verifies the physical device and asks again before any write.
5. Join the private first-start network and import the generated v2 profile.
   Enter custom secrets there, or let the Mini create unique passwords.
6. Choose content from the device's owner UI when supported. The v3 content
   block is a plan, not automatic installation; Depot integration is open.

The local offline installer remains available and needs no GitHub or Cloudflare
connection after the package is downloaded. The developer key is never used
for remote stable deployment. A first-run signed index can be replayed by a
compromised distribution endpoint; the local revision cache rejects subsequent
rollback. Protect the trust root and distribution origin. For offline recovery,
use previously verified artifacts and a physically verified release.

## Distribution layout (not published)
Website root: /deploy/releases/
GitHub: LifeRaftProject/liferaft-public, main/deploy/releases/
Both contain identical index.json, index.sig, and each stable version folder
(e.g. 1.0.0/manifest.json, manifest.sig, and board-name/firmware-file).
Exact relative file paths come from validated signed metadata. GitHub
release assets use tag vVERSION and the installer filename from the index.
Large installer ZIPs belong on GitHub Releases or a separately approved
artifact store, not embedded in the Pages static bundle.

Use tools/make-deployment-index.js to prepare an immutable candidate index
from production-signed firmware packages, optionally each installer ZIP.
The candidate is unsigned and cannot be used by any deployment client.
Sign exact index bytes with the approved release key offline (detached
Ed25519 signature, base64 representation); independently verify signatures
and SHA-256, privacy scan, licensing and physical hardware acceptance before
publishing. Pin the 32-byte public key in installer trust.json and website
assets/release-trust.js. Never put the private key in GitHub, Cloudflare, YAML,
the website or device. Keep the index revision strictly increasing.

## Remaining release gates
- No approved production signing key or public stable release currently.
- Browser-based one-click flashing requires a separately reviewed, vendored
  Web Serial ESP loader, actual chip/flash/revision checks, fuse/security
  checks, private backup, verified flash/readback, and recovery testing.
  Public website checks and downloads signed installer metadata; it never
  requests a serial port. Do not advertise direct browser flashing as ready.
- Automatic provisioning needs a reviewed owner-authenticated Mini API and
  physical integration; use the existing v2 first-start import until then.
- Android APK and Pi image are independent release types, not this format.
- Test physical Chrome/Edge, original ESP32 and ESP32-S3 before public release.

The transport-independent browser coordinator is now in browser/coordinator.js.
It verifies the signed release, checks board/security state, re-reads a
private saved backup, gates all writes on confirmation and verifies every
untouched sector after installation. Synthetic tests cover failure paths;
the real serial adapter and hardware acceptance remain pending. See
browser/README.md for the adapter contract and release gates.

## v4 packages and OTA relay
- The v4 package wrapper resolves the official repository or website mirror
  and accepts only reviewed canonical templates. The existing v3 and v2
  formats remain supported. See packages/README.md.
- browser/ota.js verifies the signed index, signed manifest, board layout and
  application digest. It downloads only the app for OTA, not the bootloader,
  partition table, settings or OTA metadata. It separates staging, owner
  activation and observed boot outcome. It refuses updates during emergency,
  critical, sleeping or unknown modes and concurrent transfers.
- Native Mini owner API routes already exist; the module is tested against
  a synthetic adapter only. Integration into the Mini frontend is the edge
  owner's task. The public website never uses owner credentials or a local
  HTTP device address. No physical flash, OTA or production key changes.
- No silent background firmware erases or activation. Stable signing key
  setup and device app-signing trust-root migration must be verified before
  a real alpha device can receive a production-signed update.

Public distribution now targets `LifeRaftProject/liferaft-public`.
The original development repository stays private. Older v3/v4 descriptors
with the original repository name are accepted only as aliases and resolved
against the public release repository; the installer never fetches private
GitHub URLs. The release destination is staged, not yet published.

Reboot handling: a lost activation response is ambiguous, never retried.
Observation can resume with a new owner session, but only the same device ID,
board, version and completed device self-test can confirm success.
