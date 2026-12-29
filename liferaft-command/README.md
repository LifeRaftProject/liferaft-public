# Life Raft Command 0.2.0-alpha.1

One place at home to look after your Life Rafts. Optional: every Life Raft works without it. Created by Robel.

[First steps on Windows without internet](docs/FIRST_STEPS.md)

**Start:** `Run-Command.cmd`, then http://127.0.0.1:4317/ on the same computer. The window shows a private code once, for creating the owner account. Print the recovery codes. Needs Node.js 22.13 or newer, and nothing else: no packages, no internet, no external account.

**Coming from the first preview:** the first start copies the database to `command.sqlite.before-N` and moves the owner, the password, the devices and the activity over. The first preview can't open the new database; its copy can.

**Device check-in.** Released Mini firmware does not provide this check-in. Full Hub is a source preview. The [source notes](docs/SCREENS.md) describe optional wired LAN check-in in Pi 2.0.0-beta.7 source. Check-in remains unverified on physical Pi and Mini hardware. Command screens show server data. Tests use simulated devices. See the [Command container preview](https://github.com/LifeRaftProject/liferaft-public/releases/tag/command-container-v0.2.0-alpha.1-2) and [published builds](https://github.com/LifeRaftProject/liferaft-public/releases).

- [Read Home Assistant sensors](docs/HOME_ASSISTANT.md) and troubleshoot missing readings
- [docs/INTEGRATION.md](docs/INTEGRATION.md): how a device connects
- [docs/UNRAID.md](docs/UNRAID.md): on a server at home. [Container preview 2](https://github.com/LifeRaftProject/liferaft-public/releases/tag/command-container-v0.2.0-alpha.1-2) provides a Docker source ZIP and Unraid template; live device pairing remains unverified.
- [docs/SCREENS.md](docs/SCREENS.md): each screen, its server part and its test

**Where things are:** `%USERPROFILE%\.liferaft-command`. The database isn't encrypted (backups are), so protect the Windows account. `import` is for files you put in, `content` is the library, `previous` has the versions before.

**Tests:** `node --test` here. They use temporary folders and other ports. The screen test uses the Edge or Chrome of this computer. `public/` belongs to the first preview and goes away once nobody runs it.
