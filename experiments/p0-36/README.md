# Life Raft Mini V3 · Preview 36

Development results and installer progress patch only. No production firmware, private keys, APKs or temporary trust roots are included.

## Physical offline tests

Both V3 boards matched their recorded USB identities and 8 MiB capacity before technician erasure. The production verifier refused the lab package. The positive tests used local HTML, an isolated browser context with network offline, a disposable manifest key and a version match for the development application 0.1.5-alpha.34. Native Web Serial connected to physical boards. No virtual serial bridge was used.

| Browser | Result | Limits |
| --- | --- | --- |
| Chrome on Mini A | Full blank check, four writes with readback and owner startup passed | Preview 35 interface |
| Edge on Mini B | Two chooser cancellations, then a scan stopped at 64% before writing. A fresh scan passed, followed by four writes, verification and owner startup | Preview 36 interface on retry. Cause of initial scan failure undetermined |

The installer checks the entire flash before writing. It writes the application, partition table, initial OTA data and finally the bootloader. An independent esptool readback verified the bootloader, partition table and app on each board. Initial OTA metadata can change on first boot. Both boards returned to open guest mode with mesh enabled and public posting off.

## What changed

Apply Progress36.patch at the site root after Site35.patch. The page now labels each segment and shows readback percentage. Pre-write USB failures tell the operator nothing was written. After a write starts, an error requires recovery checks. The offline script integrity value and download hash change together.

Run node progress.mjs beside the patched site directory using Node 22. The simulated loader covers a lost USB connection during inspection, a nonblank final byte, interrupted writes, failed readback, correct order and single-use confirmation. The staged hosted and offline browser suites passed in Chrome and Edge, including wrong board, version, offset, modified data and signature rejection. A physical cable interruption remains untested.

## Phone results

Samsung reached the open portal and received the exact home, history, guest script and English and Spanish guides. With a temporary password it initially connected, switched to a different Wi-Fi network by 9.9 seconds after reboot and required manual selection after 60 seconds. Selecting the saved guest network restored the portal without retyping. The test password was removed. Enabling a password is not a demonstrated fix for auto-join.

Fire reached the open portal. One compressed guest script transfer ended early during the first paired check. Three repeat runs with a 30-second receiver timeout matched every advertised length and decompressed file. This does not establish the cause of the first failure.

## Release review

The unsigned 0.1.5 review candidate is separate from alpha.34. Run python compare.py REVIEW_FOLDER CLEAN_BUILD with the unsigned review inputs and the clean development build. The tool compares all four segments exactly, excluding only the appended development signature sector. It cannot approve a release.

A clean ESP-IDF 5.5.7 build with a different generated-source path changed 65 bytes in the unsigned app, including its ELF identifier and checksums. Mapping the debug path alone did not reproduce the hash. A clean build using the original, byte-compared generated source directory reproduced all four segments exactly. Use a fixed generated-source path and reject any mismatch. The reviewed target SHA-256 is c1a7909bbf2cf3a74927a334fb12c97ee32c42610903579b2735048663780245.

The candidate includes the lab-sx-probe and lab-v3-us915 build markers. Review their inclusion explicitly before release. The probe runs at startup. The radio task requires an active LoRa chat for transmission. Check the physical board profile, antenna, region, session rules and fail-closed behavior independently. No approval or production signing occurred. Repeat physical tests with approved release bytes before enabling public writes.
