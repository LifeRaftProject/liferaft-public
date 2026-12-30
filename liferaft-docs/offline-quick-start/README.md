# Offline quick start and recovery

For the Mini, the Raspberry Pi 4 full hub, the Windows Mini installer and optional Command in the reviewed public source snapshot `1888febd7248e0e9f7b1640fad5a769cc63c44bd`. [Open the self-contained print reference](reference.html) before an outage. It is designed for four pages on A4 or Letter; keep it with the hardware. No internet is needed to open the saved sheet. This is not the Android or desktop host installation guide.

**Development and prerelease software; not a substitute for emergency services.** Keep independent copies of important information. Rehearse with your actual compatible device and spare media before an emergency. Do not assume an emulator result is a physical result.

## Choose your setup

- **Joining as a guest?** [Follow the guest quick guide](../GUEST_QUICK_START.md) and skip the build steps.
- **Mini for built-in guides.** [Check your board](../DEVICE_COMPATIBILITY.md#life-raft-mini) before choosing [Mini setup instructions](../../INSTALL.md#life-raft-mini). Classic has no card slot.
- **Full Hub for books or street maps.** [Prepare one item for a configured Hub](../MANUAL_RESOURCE_PREPARATION.md). Already have a file? [Find where to load it on Mini or Full Hub](../WHERE_TO_LOAD_CONTENT.md). Keep real files out of the computer demo.
- **Managing several hubs?** [Check Command’s current support](../../liferaft-command/README.md). A standalone hub works without Command.

Before an outage, [test what guests can open offline](../GUEST_OFFLINE_CHECK.md) on the setup you plan to use.

## Before going offline

| For | Obtain and verify while online |
| --- | --- |
| Hub | Rust, curl and dependencies: `cargo fetch` in `liferaft-pi`; then build/test with `--offline`. |
| Hub card | Raspberry Pi OS Lite image, matching Kiwix reader, [authorized library/maps](../REGIONAL_CONTENT_CHECKLIST.md#while-you-have-internet), radio/phone resources if used, update key. `tools/make-card.sh --check` lists missing inputs; follow the full [hub guide](../../liferaft-pi/README.md). |
| Mini pages, installer, Command | Node.js 22.13 or newer for source builds; Edge or Chrome for browser tests. Prepare the complete installer and compatible signed firmware package; never assume a loose build is accepted. |
| Mini firmware | ESP-IDF 5.5.7 in Ubuntu in WSL for this source; build dependencies and development signing keys must be prepared in advance. |

Follow [BUILDING.md](../../BUILDING.md) for source builds. Obtain the exact matching archive from official release notes, verify its integrity and trusted signature where required, and keep stable power during installation. Stop if verification fails; a checksum alone is not a signature. Never bypass secure boot, flash encryption, board checks or trust validation.

## Source-tree versions, not the latest downloadable versions

| Product in this source | Version/scope and recorded testing |
| --- | --- |
| Mini | 0.1.0-alpha.14. `esp32-classic-4mb`: original ESP32 revision 3.0 or newer, 4 MiB; this source profile was emulator tested, an older version started on one real board. `xiao-esp32s3-sense`: Seeed XIAO ESP32-S3 Sense, 8 MiB; this source profile is emulator-tested, no recorded physical result. |
| Windows Mini Installer | 0.1.0-alpha.8; Windows 10 or 11. Its historical package installed Mini 0.1.0-alpha.7, not alpha.14. Tested with a pretend board. The source installer development key signs test packages only. |
| Full hub | 2.0.0-beta.8; Raspberry Pi 4 only, 2 GB or more, card of 64 GB or more for a useful library. The source-card build has not yet been tried from a fresh copy according to the hub README; use spare media. |
| Hub radio | Heltec WiFi LoRa 32 V3, Meshtastic 2.7.26; recognized by a real hub; sending not tested in this source record. |
| Command | 0.2.0-alpha.1; Node.js 22.13 or newer, or Docker. Source-side tests with pretend devices; live device pairing not established by these tests. |

The [hardware page](../DEVICE_COMPATIBILITY.md) records source-profile limits. The installer refuses an ESP32 before revision 3, less than 4 MiB of flash, flash encryption or secure boot, and ESP32-S2, C3, C6, H2. Use only the exact compatible board profile.

### Public prerelease evidence reviewed 2026-12-28

These are dated release records, not a claim of current availability or stable status. Their archives can differ from this source checkout. Obtain and verify the exact matching release while online; the saved print sheet deliberately has no external links.

| Public release | What its notes establish |
| --- | --- |
| [mini-0.1.3](https://github.com/LifeRaftProject/liferaft-public/releases/tag/mini-0.1.3) | Experimental original ESP32 only; published app/factory binaries and a signed manifest. Not an S3/V3 release. Factory flash replaces the entire flash. An app update is not a factory image. |
| [desktop-v0.1.0-alpha.1](https://github.com/LifeRaftProject/liferaft-public/releases/tag/desktop-v0.1.0-alpha.1) | Portable Windows x64 test bundle, including Command tested locally; checksums only, not code-signed. Full Hub card tool needs a separate verified Pi card pack. |
| [command-container-v0.2.0-alpha.1-2](https://github.com/LifeRaftProject/liferaft-public/releases/tag/command-container-v0.2.0-alpha.1-2) | Docker/Unraid preview: application health and HTTPS verified on Unraid, live device pairing unverified. |
| [android-v0.3.0-alpha.5](https://github.com/LifeRaftProject/liferaft-public/releases/tag/android-v0.3.0-alpha.5) | Published Android 8+ signed test APK; native Wi-Fi pairing and transfers not physically verified in that release. |
| [p0-preview.39](https://github.com/LifeRaftProject/liferaft-public/releases/tag/p0-preview.39) | Cumulative Android source patch, published source ZIP only. Separate preview report records two V3 boards running Mini 0.1.5-alpha.34; Samsung foreground restart recovery and Fire manual rejoin in the observed trials. No public V3 firmware or APK in this patch, no production installer claim. |

[Release signing procedure](../RELEASE_KEYS_PROCEDURE.md): production signing is a separate gate. Verify the exact artifact using a trusted key. Do not confuse a development package, released experimental binary, or checksum list with approval for production use.

## Life Raft Mini

1. Read the [installer notes](../../liferaft-installer/README.md). For a prepared Windows installer folder, double-click `Install Life Raft.cmd`. Connect one intended board using a data cable; confirm the board/profile, read the backup/write summary, and explicitly approve only the intended write. Preserve an independently verified private backup before any erase or reinstall.
2. Join the Mini's private first-start Wi-Fi using its own private card. For the source builds since 0.1.0-alpha.4, open `http://liferaft/` or `http://192.168.219.1/`. The older 0.1.0-alpha.1 used 192.168.50.1. Use the address shown by your actual device; join only trusted hardware.
3. Set your own passphrase, country and language. Save the recovery code privately; the source setup prompt is “Last four characters of the recovery code.” A [setup profile](../../liferaft-mini/frontend/SETUP_PROFILES.md) can fill choices but must not be treated as a credential backup.
4. Enable guest access explicitly when ready. Put up only the guest card, never the owner card. Keep `%LOCALAPPDATA%\LifeRaft\PrivateBackups` protected; backups may contain passwords.

### Recovery (source procedures, not a guarantee)

| Problem | Try with trusted hardware |
| --- | --- |
| Portal or hotspot unavailable | Join the intended Wi-Fi; type its numeric address. Follow the device's button/restart guidance. |
| Owner Wi-Fi needed, no button or computer | For the source from 0.1.0-alpha.4: three approximately 3-second plug/unplug starts, then leave powered. This procedure was documented/tested without a real board. Verify that owner access returned. |
| Owner Wi-Fi password lost | Windows installer → **Recover access** → confirm the USB device → **Show the owner Wi-Fi**. |
| Passphrase lost, code available | On the Mini sign-in page choose **I forgot the passphrase**. On **Use the recovery code**, complete the form and choose **Set the new passphrase**. The code works once. Save its replacement privately. |
| Passphrase and code both lost | **Reset erases the owner and settings** (hotspot settings, notices, approvals, log). The installer shows **I lost both** under **Recover access** only for a running Mini. The saved copy still needs the old passphrase. Read the confirmation before deciding. |
| Update fails to start | Keep power stable; the source documents a two-minute rollback attempt. Check the actual version and access. If not recovered, use the installer/verified backup or obtain help; don't assume rollback succeeded. |
| Board not found or partial write | If the board is missing, try a data cable and direct USB port. For a compatible board, hold BOOT while connecting and release. After a partial write, stop and verify the device and backup before considering reinstall or restore. **Keep the owner and settings** may be unavailable. **Start fresh** erases everything on the board. |
| Damaged card | Follow device shutdown/removal instructions; a Mini can work without card packages. Preserve the original card and prepare a separate replacement. |

## Raspberry Pi 4 full hub

1. Prepare a spare card using the [hub guide](../../liferaft-pi/README.md); verify the target before writing. Keep `keys/updates.private` protected with a private offline backup; possession confers update authority.
2. Start the Pi. Join private Wi-Fi “Life Raft” using its own setup sheet; open `http://liferaft/` or `http://192.168.51.1/`. Follow the dashboard's certificate setup; do not bypass a certificate or fingerprint mismatch. Under Settings, make and keep recovery codes private. Enable “Life Raft Guest” only when ready; guests open `http://liferaft/` or `http://192.168.50.1/`.

**Optional PC demo**

Use an isolated demo workspace with empty folders or fictional samples only. A fresh preview from this source selects no optional library items for guests by default. Older previews may have shared everything. Saved choices can persist. Review **What Guests See**. Keep real files out of the demo.

Check the [preview paths](../../liferaft-pi/README.md#try-it-on-your-computer) first.
Check document and archive overrides. Changing `LIFERAFT_LIBRARY` does not
redirect `library/maps`, `build/text` or `build/apps`. A separate workspace
may reuse the same account’s saved choices. Use `--share-all` only to
deliberately share an entire fictional demo catalog.
In the isolated `liferaft-pi` workspace, run `bash tools/preview.sh`.
The guest page is at `http://localhost:8090` and the dashboard at
`http://localhost:8443`. Wi-Fi and radios are simulated.

| Problem | Try |
| --- | --- |
| Dashboard password forgotten | Enter an unused recovery code in “Dashboard password”, choose “Sign in” and set a new password. |
| Recovery codes also lost | With the hub's protected `keys/updates.private`, follow `tools/new-password.sh` in the hub guide; use the USB drive named `MEDIA` as instructed. If the update key is also lost, preserve the old card and prepare a separate card; no recovery guarantee. |
| Vault or Incident Desk passphrase lost | These are encrypted with the passphrase, including their backups; preserve data, but do not expect password-reset recovery. |
| New version doesn't start | The source attempts rollback to a usable previous version; verify the actual boot and access. Keep the working card and use a different card for trials. |

Dashboard authentication does not encrypt the entire card. Protect the physical card and private backups.

## Life Raft Command (optional)

Every hub and Mini works without it. Source version local start: in `liferaft-command`, run `node server.mjs` (or `Run-Command.cmd` on Windows), then open `http://127.0.0.1:4317/` on the same computer. Use the one-time private code from the console to create the owner account and keep the recovery codes private.

Keep Command on a trusted private management network, use HTTPS and trusted certificate verification for network access, and keep guests away. Never forward it publicly or expose it through a public tunnel; use your own VPN if remote access is needed. **Keep the legacy unencrypted device listener on port 4318 disabled.** Do not enable it just to test a device. Follow current [integration notes](../../liferaft-command/docs/INTEGRATION.md) and supported authenticated encrypted transport. Source-side check-ins and the beta.7 hub addition do not establish successful live pairing.

Windows source data: `%USERPROFILE%\.liferaft-command`. [Unraid guide](../../liferaft-command/docs/UNRAID.md) describes Docker/Compose and 512 MB memory cap. The database is not encrypted by default; protect the owner account/data folder.

Before updating, create and download an encrypted Command backup, verify it can be restored separately and copy the library `content` folder independently. Preserve the old image/version and original data. For rollback, stop Command first; follow the exact version-matched guide for `command.sqlite.before-N` and `command.sqlite-wal`/ `command.sqlite-shm`. Do not remove the only copy. For restore, stop it and follow `node server.mjs restore` with the verified backup; preserve the pre-restore copy, confirm data/access, and never run a restore against an active database.

## Verify and print

```sh
node liferaft-docs/offline-quick-start/check.mjs
```

Run the checker in the matching public source projection, not an unrelated development checkout. It deliberately fails when source evidence or versions drift. The source facts are checked against exact files; release records and the dated physical evidence were reviewed separately, not verified by the offline checker. Print the saved HTML in a browser on A4 or Letter; choose normal scaling, disable browser headers/footers and check the preview. Store credentials and backups separately; print no secrets.
