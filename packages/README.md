# Life Raft Mini packages

Use a version 4 host deployment profile with the package reference:

    schema_version: 4
    packages:
      liferaft: "github://LifeRaftProject/liferaft-public/packages/mini-classic.yaml@main"

The remaining profile is the existing version 3 firmware/content/setup
sections. Generate one from liferaft.page/deploy. The generic mini,
mini-classic and mini-s3-sense packages select the compatible hardware
profile. The files are not ESPHome packages. They contain no commands,
credentials or private configuration. The host resolves only known
official repository paths or their website mirror; the remote bytes must
match the exact reviewed local template before retrieving signed firmware.
The signed index chooses the actual stable release, optionally pinned.
Changing main cannot silently inject a new package schema or release key.
Version 3 host profiles and version 2 first-start setup are still read.

First install requires a compatible local USB installer or a separately
approved browser flasher. Afterwards, the Mini accepts only appropriately
signed application updates through its existing owner-only update API.
The device's application-signing root is distinct from the Ed25519
distribution manifest key. A board currently running an experimental
application signing root cannot be migrated to production OTA merely by
publishing a distribution manifest; use the release-owner-approved
migration procedure, backup and physical acceptance test.

The website and private repository are independent of the Mini after
download. The phone relay does not require Command or Unraid. The browser
cannot silently move private data between an HTTPS public site and a
local HTTP hotspot; download the verified app and use the Mini's existing
authenticated upload, or integrate a reviewed same-origin relay.
