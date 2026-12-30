# Build from source

Created by Robel.

Get the source, then build only the parts you want. Every build number is used once: raise it before you hand a build to anybody.

## What you need

| Part | Needs |
| --- | --- |
| Hub | Linux or Windows with Ubuntu in WSL, Rust (stable, edition 2024), `curl` |
| Mini pages | Node.js 22.13 or newer; Edge or Chrome for the browser tests |
| Mini firmware | Windows with Ubuntu in WSL, ESP-IDF 5.5.7 |
| Installer | Windows, Node.js 22.13 or newer |
| Command | Node.js 22.13 or newer, or Docker |

The downloads (tools, libraries, maps, books) come from their own publishers. The build itself works without the internet once they are there.

## Hub

In Ubuntu, in the folder `liferaft-pi`:

```bash
cargo fetch                       # once, with the internet
cargo test --offline              # the tests
cargo build --offline -p liferaft
```

**Before starting the [computer preview](liferaft-pi/README.md#try-it-on-your-computer)**

Use an isolated demo workspace with empty folders or fictional samples only. A fresh preview from this source selects no optional library items for guests by default. Older previews may have shared everything. Saved choices can persist. Review **What Guests See**. Keep real files out of the demo.

Use `--share-all` only to deliberately share an entire fictional demo
catalog. Omitting it later does not undo saved selections.
Check [settings](liferaft-pi/tools/dev/settings.sh) and any
`LIFERAFT_DOCUMENTS` or `LIFERAFT_ARCHIVES` overrides.
Changing `LIFERAFT_LIBRARY` still leaves the preview reading `library/maps`,
`build/apps` and `build/text` in this workspace. A separate project folder
can still reuse the same account’s saved preview choices. If unsure, stop.

Wi-Fi and radios are simulated.

```bash
mkdir -p library/documents library/archives
bash tools/preview.sh
```

On Windows, `Try Life Raft 2.cmd` and `Test Life Raft.cmd` do the same through Ubuntu.

Your own settings, such as your time zone or where your library is, go into `tools/dev/here.sh`, see `tools/dev/settings.sh`. Never share that file.

A memory card needs more: the Raspberry Pi OS Lite image, the Kiwix reader for the Pi, your library and maps, and your own update key (`liferaft new-key --out keys`). `tools/make-card.sh --check` lists what is missing. This step has not yet been tried from a fresh copy of this source.

## Mini

The pages, from the top folder of the source:

```powershell
node liferaft-mini/frontend/tools/build.js --out FOLDER
node liferaft-mini/frontend/tests/test-texts.js
node liferaft-mini/frontend/tests/verify-build.js FOLDER
node liferaft-mini/frontend/tests/test-contract.js FOLDER
node liferaft-mini/frontend/tests/browser-tests.js --build FOLDER
```

The firmware needs your own development keys, made once:

```powershell
node liferaft-mini/firmware/tools/make-development-keys.js
```

`liferaft-mini/firmware/tools/env.sh` says where it looks for ESP-IDF in Ubuntu: under `~/liferaft-mini-build`. If yours is somewhere else, adjust that file. Then:

```powershell
node liferaft-mini/firmware/tools/build-classic.js
```

See the [firmware notes](liferaft-mini/firmware/README.md) before you put anything on a board.

## Installer

The installer only installs a signed firmware package that you built yourself. Its first package names your key in `liferaft-installer/trust.json`. See [its notes](liferaft-installer/README.md). Some of its tests need such a package.

## Command

```powershell
cd liferaft-command
node --test
node server.mjs
```

[Its notes](liferaft-command/README.md) say how to run it in Docker.

## Releases

Updates of the hub and packages of the Mini are signed. A release needs keys that never touch a development computer: see [signing releases](liferaft-docs/RELEASE_KEYS_PROCEDURE.md).
