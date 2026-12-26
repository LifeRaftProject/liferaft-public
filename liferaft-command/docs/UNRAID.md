# Life Raft Command on an Unraid server

Status, December 25, 2026: these files are written and checked by reading and by running the same program with the same settings outside a container. **The image has not been built and nothing was installed on a server.** Building it downloads the official Node.js image (`node:22-alpine`, roughly 55 MB) from Docker Hub.

Command is optional. Every Life Raft works without it, and without this server.

## What it needs
- Docker with Compose, 512 MB of memory at most, and space for your library.
- A folder for the data, for example `/mnt/user/appdata/liferaft-command`, that user 99, group 100 (Unraid's `nobody:users`) may write to. Use a pool that is not the array if you can: a database does not like a drive that sleeps.
- A folder for files to import. It is mounted read-only.
- An https certificate for the name you open. Command refuses to start on a network without encryption.

## Install
1. Copy `liferaft-command` to the server and open its `deploy` folder.
2. Copy `command.env.example` to `command.env`. Set the exact address.
3. Put `cert.pem` and `key.pem` in the `tls` folder, or use your own https proxy as the example says.
4. Create a file `.env` with `LR_BIND` (the server's address in your home network), `LR_DATA`, `LR_IMPORT` and `LR_TLS`.
5. `docker compose build`, then `docker compose up -d`. (If you prefer Unraid's native Docker Manager UI instead of Compose, import `deploy/unraid-template.xml` after building `liferaft-command:0.2.0-alpha.1` locally; it preconfigures `--user 99:100`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges`, `512m` memory cap, and read-only `/import` and `/tls` mounts.)
6. `docker compose logs liferaft-command` shows the private first-run code once. Open the address, create the owner account and print the recovery codes. The code stops working when the owner exists.

## The network
- Publish the port only on the server's own home address. Do not forward it on your router and do not put it on a public tunnel.
- From outside, use your own VPN, for example WireGuard on Unraid.
- Guests of a Life Raft must not reach this server. Keep the guest Wi-Fi in its own network.
- Port 4318 is only for devices. It has no pages and no accounts. Every message there is signed. It isn't encrypted, so private files are never sent over it. Leave it off until a Life Raft can check in.

## Updating, and going back
1. Make a backup in Command, download it, and keep it somewhere else.
2. Keep the old image: `docker tag liferaft-command:0.2.0-alpha.1 liferaft-command:before`.
3. Build the new version and start it. Before it changes the database it saves a copy next to it, `command.sqlite.before-N`.
4. To go back: stop the container, put the copy back as `command.sqlite` (remove `command.sqlite-wal` and `command.sqlite-shm`), and start the old image. An older version refuses a newer database, and changes nothing in it.

## Backup and restore
A backup made in Command has the accounts, devices, supplies, incidents and keys, and is encrypted with your passphrase. It does not have the library. Copy the `content` folder separately.

To restore, stop the container and run it once by hand:

    docker compose run --rm -it -v /path/to/backups:/restore:ro liferaft-command node server.mjs restore /restore/FILE.lrbackup

What was there before is kept in `before-restore-…` in the data folder.

## Secrets
There are no passwords in the image, in `compose.yaml` or in `command.env`. The keys of this server are made at the first start and stay in the data folder (`server-key.pem`, `secrets.key`). Protect that folder. Back it up only encrypted.
