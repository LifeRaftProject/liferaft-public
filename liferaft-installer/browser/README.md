# Browser flasher development gate

The coordinator is a transport-independent browser module, not a flasher
that is ready to connect to a real USB device. Node tests use a synthetic
Ed25519 key, signed release fixture and in-memory flash. Run:

    node --test liferaft-installer/browser/coordinator.test.js liferaft-installer/remote-release.test.js

A production deployment must supply a reviewed Web Serial transport on a
dedicated installer origin. No serial access is allowed from the public
information site. This module never invokes navigator.serial itself.

Transport contract (all operations on the same exclusive port, with explicit
user permission and no automatic reconnection):

- identify(): returns locally probed chip, flashBytes, revision, stable
  device identifier, secureBoot, flashEncryption, downloadDisabled,
  rawReadback and sectorPreservation. Unknown security state is a refusal,
  not false. Board identity requires explicit physical-model confirmation in
  addition to chip and flash size; generic S3 does not imply XIAO Sense.
- read(offset, length): raw flash bytes, exact requested length.
- writeSegment(offset, bytes): erase/write only the affected sectors;
  no blanket erase, no modifying fuse bits or security settings, no
  implicit reboot. The loader must prove it can read and write as above.

Before requesting the port, verify the production trust root, signed index,
revision and manifest. The interface must persist the highest accepted
index revision locally and pass it to the coordinator. After identifying
the board and hash-checking all firmware, read the complete flash twice and
compare. Save the backup locally (it may contain credentials); ask the
user to choose its private destination and select/read the saved file to
verify its SHA-256. Do not send backups, IDs, passwords, or analytics to
the website. Keep the original backup available after all errors.
The typed confirmation includes the board ID. Reidentify and reread the
device immediately before any write. Read each written segment and the
full flash again; verify unchanged sectors and the owner partition.
Never claim success until these checks and an independent boot/setup
verification are complete. Keep power connected; on interrupted or
failed write stop further automatic writes and explain local recovery.
Physical restoration requires a separate approved test.

The existing v2 setup YAML is imported on first start; automatic owner
provisioning is not implemented. The website stays in planning mode until
a production-key-signed release exists and a real hardware acceptance run
passes. A development key or alpha build is never silently treated as a
public stable release. esptool-js is the candidate vendor dependency;
download/lockfile/license audit and security-state/readback feasibility
must be completed before wiring the adapter. If security checks are not
available through the loader, keep browser writing disabled.
