# Life Raft Installer

The Windows Desktop ZIP does not include the Mini Installer. You need
the separate, complete Installer folder. [Compare Windows packages](../INSTALL.md#host-or-manage-a-network).

You need Windows 10 or 11. For a Mini, use a USB cable that carries data. Some cables only charge.

If you downloaded the ZIP file, extract the entire ZIP to a folder on your PC. Open the extracted folder, not the ZIP file. Double-click **`Install Life Raft.cmd`**. It opens the installer in the browser. Everything runs on this PC. Keep the installer's small window open until you're done.

## Mini memory cards

**Do not start a Mini memory-card write with this Installer.** Card writing
is paused in this source version because the Installer cannot reliably
detect a card swap. **Mini memory card availability** is informational only.
The Installer does not scan for cards, stage documents or write to a card.
Keep the originals on your PC. Selecting documents does not create a
transferable package. There is no PC export for Mini content.

Older versions may still offer a write button. Do not use it. If a write
is already running, keep the card connected until it finishes. Treat any
failed or uncertain result as unverified. Do not retry or publish that copy.

The Mini’s built-in guides work without a card.

## For developers

| What | Command |
|---|---|
| Put the checked Mini builds into a signed firmware package | `node tools/make-firmware-package.js --log esp32-classic-4mb=LOG --log xiao-esp32s3-sense=LOG` with the logs of two complete, clean emulator runs |
| Make the folder and ZIP for a PC without developer tools | `node tools/make-installer.js` Use an output folder that supports hard links (for example, on NTFS). The builder never replaces an existing ZIP of the same name. For a new release, increment `VERSION`. |
| Rules, with a pretend board | `node --test test.js classic.test.js tests/flows.test.js` |
| Board family classification | `node --test tests/board-family.test.js` |
| Package order and error details | `node --test tests/package-order.test.js tests/error-details.test.js` |
| All Mini pages in Edge or Chrome | `node --test tests/pages.test.js` |
| Raspberry Pi pages in a browser with a pretend hub | `node --test tests/pi-pages.test.js` |
| Setup profiles (make, open, download) in Edge or Chrome | `node --test tests/setup-profile.test.js` |
| Codes on the printed cards, read back from a picture | `node --test tests/card-codes.test.js` |
| Memory card hold and information page | `node --test tests/card-hold.test.js` and `node --test tests/card-pages.test.js` |
| Espressif's real tool with an emulated ESP32, about a minute | `node --test tests/emulated-board.test.js` |

Before sharing the ZIP, extract it into a new folder and start `Install Life Raft.cmd` from there. The packaging check starts a copy of the staged folder before creating the ZIP. It does not test the extracted archive.

The installer never builds firmware and never takes a loose build. It takes only the signed firmware package. If that is missing or changed, it says so and writes nothing.

| Part | Job |
|---|---|
| `main.js`, `server.js` | Local server on 127.0.0.1 with a key that is new at every start |
| `lib/mini.js` | Look, save, install, restore, erase settings. Every write needs a fresh, checked copy and a yes on the page. |
| `lib/firmware.js` | Checks the signature, the board, the places and the checksums |
| `lib/tools.js`, `lib/Serial.cs` | Espressif's tool with fixed checksums, and a small USB helper that Windows' own compiler builds at the start |
| `web/` | The pages |
| `lib/pi.js` | A running Raspberry Pi through its own dashboard |
| `web/card.js` | Mini memory card availability. Information only. |
| `tests/fictional-memory.js` | Simulated card storage for tests only. Excluded from the portable Installer. |
| `cards.js` | Printed cards and codes |
| `inspect.js` | Checks a build before it gets into the package |

Older single steps for one board at a time: `Setup-Classic-Mini.cmd` (builds first), `Backup-Mini.cmd`, `Identify-Mini.cmd`, `Choose-Mini.cmd`, `Owner-Mini.cmd`.

Backups are in `%LOCALAPPDATA%\LifeRaft\PrivateBackups`. They can hold passwords. Never show, move or upload them.

## Lost data on the cable

Not every cable, USB port and PC keeps up with the fast speed. The installer reads and writes in pieces of about 25 seconds. After a fault it goes on more slowly: 460800, 230400, then 115200 baud with up to five tries and smaller pieces. It remembers the speed for this board until it is closed. A pulled cable or a busy port is reported at once. Every error names the step and says if the board is unchanged, incomplete or complete.

Between the steps the board stays in its loading mode. A Mini writes to its own memory at every start, so a check after a start would find a difference, and three quick starts would open the owner Wi-Fi.

## Versions

The installer has its own number in `VERSION`. The start page shows it at the bottom. Raise it before every new package. A number is used once.

| Version | What is new | Package |
|---|---|---|
| 0.1.0-alpha.8, December 25, 2026 | Prepares a Mini for somebody else: saves a private copy, erases the whole board, installs, and prints a card for the first start. Installs Mini 0.1.0-alpha.7. Tested with a pretend board. | 67,817,616 bytes, SHA-256 `5edb9484839d2325e05ab7129a0ef4df0a5676754f4a48e52864dd14aab2ed83` |
| 0.1.0-alpha.7, December 25, 2026 | Installs Mini 0.1.0-alpha.7. | Replaced on the same day by alpha.8 |
| 0.1.0-alpha.6, December 25, 2026 | Works in pieces, goes on more slowly after a fault, says at which step it stopped and what happened to the board. Installs Mini 0.1.0-alpha.5. | 67,847,517 bytes, SHA-256 `a2c205ab23275b318aad0ff12bde7a2d903d76f8e1e6ce2fd067e650e563f48d` |
| 0.1.0-alpha.5 and older | Had the number of the Mini they install | `…alpha.5`: SHA-256 `19eeb8a6c6d8e42714e8b8c0fef8491fa2d4d0b792ab49a876d1083ecf9209c3`. Stops when the cable loses data. |

## Keys

`trust.json` names the public keys. The development key signs test packages only, and the installer shows that they are test versions. There is no release key yet.
