# Life Raft Mini firmware

## Development builds on Windows with Ubuntu in WSL

Use the project files in place. A downloaded launcher by itself cannot find its supporting files. No download, physical flash, erase or fuse programming is part of the build. ESP-IDF 5.5.7 and its tools have to be in the folder that firmware/tools/env.sh names (LRB), and LR_BUILD can name another place for the results.

- Build-Classic-Mini.cmd prepares production web assets and builds the experimental ESP32 revision 3, 4 MiB profile with your development key. Make the keys once with `node firmware/tools/make-development-keys.js`; it never replaces a key that is already there. The Node entry point is firmware/tools/build-classic.js. Add --prepare-only for a source generation check.
- Test-Mini.cmd runs firmware/tools/regression.js. It builds three signed test variants and an emulator image, runs the S3 regression, then builds and inspects the physical S3 and classic images only after the emulator suite passes. It requires the existing generated XIAO assets. Regenerate those after any content, UI or version change with firmware/tools/prepare-all.js. A failed run leaves old device files in place. Check the log before using any result.
- Test-Portable-Core.cmd runs the portable C unit suite with sanitizers and 60 seconds of random inputs, followed by the firmware access contract. It uses the existing pretend-mini assets.
- Keep one build active at a time. The regression lock and timestamped logs live under the Windows user profile in .liferaft-build/mini/firmware. Do not clear a live lock. Never publish logs without checking them for sensitive test data.
- The build needs Ubuntu in WSL and an ESP-IDF 5.5.7 that is installed already. It works offline.

## Compatibility

| Profile | Application slots | First installation | Restrictions |
|---|---|---|---|
| esp32-classic-4mb | 2 x 1856 KiB | classic folder | Original ESP32 revision 3 or above, 4 MiB, UART0, no external RAM or unverified GPIO. Timer wake only. |
| xiao-esp32s3-sense | 2 x 3072 KiB | device folder | XIAO ESP32-S3 Sense, 8 MiB. Confirm the exact board, memory and card wiring on hardware. |

The emulator uses its own network, test storage and build marker. It cannot establish Wi-Fi range, spare memory on the classic chip, or physical recovery. Never use its binaries or the deliberately broken test updates on a board.

## Gates before hardware use

Run the inspector against the matching device directory with the profile ID as its second argument. The inspector checks a candidate structure, not publisher trust. Compare the board profile, release signature, hashes, offset metadata and installed firmware independently. A full installation uses every file in the verified initial-install manifest. An application binary alone is insufficient for a fresh board.

Do not overwrite a board without an explicit target decision and a verified private backup. The development key is unsuitable for distribution. No real board has passed application testing in this project.
