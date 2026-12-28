# Mini V3 installer qualification

## Before a release

Use the V3 path only for a physically confirmed 8 MB ESP32-S3 V3 with the correct 915 MHz antenna and regional configuration. USB capacity alone cannot establish the radio type. Keep classic releases separate. This directory contains no firmware.

The live installer expects 0.1.4. The recovery tests use development firmware. Do not relabel a development build. For a new release, align the firmware, release review tool, browser verification and first-boot checks in both the hosted and offline editions. Rebuild the offline HTML and its script integrity hash. Have an independent reviewer check the exact source and unsigned binary, including radio defaults, privacy, hardware markings, rollback, partition layout and update keys. Record the reviewer and exact hashes outside the package.

1. Use the reviewed application signed by the release owner. Use the approved content public key, bootloader, partition table and initial OTA metadata. Keep private keys offline.
2. Run review_v3.py with the segment folder, trusted review JSON, application public PEM, approved espsecure executable and a new manifest output path. Compare the unsigned manifest with the approved offsets, sizes and SHA-256 values. The helper accepts the current 0.1.4 target only.
3. Have the release owner sign the exact manifest bytes using the distribution key corresponding to the installer pin. Store the base64 signature as manifest.sig. The bundle folder must contain only manifest.json, manifest.sig, bootloader.bin, partition-table.bin, ota_data_initial.bin and liferaft-mini.bin.
4. Run assemble_v3.py with the bundle folder, separate trusted review JSON, application public PEM, espsecure executable and new ZIP path. Use a trusted machine and independently authenticated review inputs. Never use review metadata supplied inside a candidate ZIP. The tool verifies the pinned distribution signature and checks the reviewed segments before writing the archive. It cannot authorize a release.
5. In desktop Chrome and Edge, qualify both installer editions using a blank spare and a populated device. Verify that selecting new files clears confirmation. Check that occupied devices are refused. Verify startup, guest setup, protected updates and failed-trial rollback. Record the actual USB chooser paths and results before publication.

## Interrupted USB installation

Keep power connected. Record the last successful stage. After reconnecting, check whether an existing Mini still starts. If it does, use its normal Admin update path. A failed read is inconclusive. If the read-only check finds data, stop. Do not try the classic installer or erase an unknown device.

For a confirmed disposable lab spare only, the technician should verify the physical board, USB identity and flash size against the lab inventory before any destructive recovery. Recheck the signed package. Return the spare to a known blank state with the approved service tool, repeat the full 8 MiB read, write the application first and bootloader last, and compare each segment with its input. Verify first boot and reconfigure the spare. This procedure cannot preserve existing settings after erasure.

## Withdrawal

If a defect appears, remove the affected download and restore the previous verified installer and release listing. Check both live domains and classic Mini availability. Publish the affected digest, symptoms and recovery guidance. A withdrawn file may still exist offline. Removing the link cannot revoke already downloaded packages. Rehearse with a staging release before public launch.
