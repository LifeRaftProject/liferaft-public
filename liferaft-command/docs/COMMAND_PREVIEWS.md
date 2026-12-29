# Choose a Command preview and check your household

Command is optional. You can use it on one computer without connecting any hubs. These are development previews. Keep independent copies of important information.

## Choose the download you have

For a Windows x64 PC, the portable bundle is the simplest starting point. Use the named release asset. The automatic GitHub source archives contain a repository snapshot.

| What you have | How to start |
| --- | --- |
| [Windows desktop preview](https://github.com/LifeRaftProject/liferaft-public/releases/tag/desktop-v0.1.0-alpha.1) · `LifeRaft-Desktop-0.1.0-alpha.1-win-x64.zip` | Compare the ZIP with the release checksums, extract the whole folder and run `Verify files.cmd`, then `Start Command.cmd`. Node.js is included. The bundle is unsigned. Leave system protections on. |
| This repository’s `liferaft-command` folder | Supply Node.js 22.13 or newer with built-in SQLite. On Windows open `Run-Command.cmd`, or run `node server.mjs` from that folder. The default local address is `http://127.0.0.1:4317/`. |
| [Command container preview 2](https://github.com/LifeRaftProject/liferaft-public/releases/tag/command-container-v0.2.0-alpha.1-2) · `LifeRaft-Command-0.2.0-alpha.1-container2.zip` | This is Docker build source with an Unraid first-install template. The first build needs internet for the base image. Follow the included README for private HTTPS, persistent storage and upgrades. Keep the device listener off. |

The desktop bundle’s **Start Windows Host** opens a separate application. Use the same launcher and data folder each time. The repository launcher defaults to `%USERPROFILE%\.liferaft-command`. If earlier records seem missing, check which launcher and data folder you used before starting over.

## First visit

1. Open the address shown by Command. Keep the local window open. For a container, use the private HTTPS address and check the certificate as described in the release README.
2. If **Create the owner account** appears, use the private first-run code from the window or container log. Store the recovery codes offline. If **Sign in** appears, use the existing account.
3. Open **Readiness** and start with **This household**. You can also keep a supply list in **Inventory**, organize local files in **Content library** and record an **Emergency practice**. Available controls depend on your role.

## Before relying on a report

- **Backup of Command** checks the latest backup. A damaged backup is a problem. An unchecked backup or one verified more than 90 days ago needs attention. Keep library files separately.
- **Files in the library** reflects the last file check. A failed check is a problem. A successful check older than 90 days needs attention. A file check cannot tell you whether you have every guide you need.
- **Emergency practice** counts a finished practice. After 180 days it needs attention again.
- **Not known** means evidence is missing. Read the reasons and dates. The totals count checks, including those for visible devices. The problem list shows at most 200 entries.
- **Print** or **Save a report** captures a point in time. Keep the report private and check the live page again when conditions change.

The Windows release notes report local Command testing. The [repository’s Unraid instructions](UNRAID.md) describe checks outside a container. The newer container release notes report application health and HTTPS on Unraid. Neither establishes live device pairing. Released Classic Mini firmware lacks Command check-in. Full Hub remains a source preview. A dashboard alone cannot confirm that physical equipment works.
