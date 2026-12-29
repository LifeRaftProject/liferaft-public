# Life Raft Command 0.2.0-alpha.1

One place at home to look after your Life Rafts. Optional: every Life Raft works without it. Created by Robel.

**Start:** `Run-Command.cmd`, then http://127.0.0.1:4317/ on the same computer. The window shows a private code once, for creating the owner account. Print the recovery codes. Needs Node.js 22.13 or newer, and nothing else: no packages, no internet, no account.

**Coming from the first preview:** the first start copies the database to `command.sqlite.before-N` and moves the owner, the password, the devices and the activity over. The first preview can't open the new database; its copy can.

**What is real, and what isn't yet:** everything on a screen comes from this server. No released Life Raft Pi or Mini checks in yet. The check-in is finished on this side and tested with pretend devices that sign like real ones. See [docs/SCREENS.md](docs/SCREENS.md).

- [docs/INTEGRATION.md](docs/INTEGRATION.md): how a device connects
- [docs/UNRAID.md](docs/UNRAID.md): on a server at home. [Container preview 2](https://github.com/LifeRaftProject/liferaft-public/releases/tag/command-container-v0.2.0-alpha.1-2) provides a Docker source ZIP and Unraid template; live device pairing remains unverified.
- [docs/SCREENS.md](docs/SCREENS.md): each screen, its server part and its test

**Where things are:** `%USERPROFILE%\.liferaft-command`. The database isn't encrypted (backups are), so protect the Windows account. `import` is for files you put in, `content` is the library, `previous` has the versions before.

**Tests:** `node --test` here. They use temporary folders and other ports. The screen test uses the Edge or Chrome of this computer. `public/` belongs to the first preview and goes away once nobody runs it.
