# Device protocol

This is the authoritative contract between the Mini's firmware, its web interface and the installer. The data formats are the schemas in `liferaft-shared/schemas`.

## Life Raft Mini, HTTP, version 1

### General rules

- Addresses: `http://liferaft/` and `http://192.168.219.1/`, port 80. The number is set in `liferaft-mini/profiles/network.json`. Versions before 0.1.0-alpha.4 use 192.168.50.1. No HTTPS and no redirect to HTTPS.
- All API answers are JSON with `Cache-Control: no-store`.
- Every answer has a `schema` field such as `liferaft.public-catalog/1`. The page refuses an answer it can't validate.
- Changes need `Content-Type: application/json` and the header `X-Life-Raft: 1`. Signed-in changes also need `X-Life-Raft-Token` with the token from the session.
- Setup, administration and every guest change (posting and reporting on the message board) accept only the host names `liferaft`, `liferaft.local` and the number address, and an `Origin` that matches.
- A change is confirmed only after the device has read the stored value back. The answer contains what is stored.
- Errors look like `{"schema":"liferaft.error/1","error":"wrong_passphrase","field":null,"retry_after":5}`.

| Status | Meaning |
|---|---|
| 400 | The request can't be read, or a value isn't allowed. `field` names it. |
| 401 | Not signed in, or a wrong passphrase |
| 403 | Token, host or origin is wrong |
| 404 | Not available on this network. The same answer for "doesn't exist" and "not here". |
| 409 | The state has changed, or the step isn't possible now |
| 413 / 415 | Too large / wrong type |
| 429 | Too many tries or connections. `retry_after` in seconds. |
| 503 | Something the request needs isn't working, such as the card |

### Guest surface

| Request | Answer |
|---|---|
| `GET /api/v1/public/bootstrap` | `public-catalog`: product, firmware, a start number that changes at every start, time and its quality, the owner's region with its emergency number, whether the hotspot needs a password and how long a session lasts, built-in content version, current notices, the home page choices, published packages, whether the message board is off, read only or on |
| `GET /api/v1/public/messages` | `messages`: the board, newest first, ten at a time. A reply names its message. 409 when the board is off |
| `GET /api/v1/public/messages-before/<n>` | The ten before number `n`, from the answer's `older` |
| `POST /api/v1/public/messages` | Body `message-post`: name, text, category, reply. Answer `message-posted`, `visible` or `waiting` |
| `POST /api/v1/public/reports/<id>` | Marks a message for the owner, once for each phone. Answer `message-reported` |
| `GET /content/<package>/<file>` | A file from a published package. Supports ranges. |
| `GET /` and the files in the guest list | The guest page |
| Connection checks of phones | Redirect to `http://liferaft/` |

### Setup surface

Only on the owner network, only while the Mini has no owner.

| Request | Body | Answer |
|---|---|---|
| `GET /api/v1/setup/status` | | `setup-status`: device, suggested name and password, limits, card state |
| `POST /api/v1/setup/commit` | `setup-request` | `setup-result`: recovery code, guest network, new owner network, session token. Setup is closed from this moment. |

### Administration surface

Only on the owner network, only when the Mini has an owner. All except the first three rows need a session.

| Request | Body | Effect |
|---|---|---|
| `POST /api/v1/admin/session` | passphrase, phone's time | Signs in |
| `POST /api/v1/admin/recover` | recovery code, new passphrase | Sets a new passphrase, gives a new code, ends all sessions |
| `GET /api/v1/admin/session` | | Whether somebody is signed in, and the token if so |
| `DELETE /api/v1/admin/session` | | Signs out |
| `GET /api/v1/admin/state` | | `admin-state`: everything the pages show, without passwords |
| `GET /api/v1/admin/guest-access` | | Guest network with its password, for the guest card |
| `PUT /api/v1/admin/hotspot` | name, access, password, session, limits, channel | Takes effect at the next start of the hotspot |
| `PUT /api/v1/admin/region` | country and emergency number | Changes the number that the guides and the emergency button show |
| `PUT /api/v1/admin/power` | `power-profile` | Changes the mode and times |
| `POST /api/v1/admin/announcements` | `announcement-request` | Adds a notice, up to 8 |
| `PUT /api/v1/admin/announcements/<id>` | `announcement-request` | Changes it |
| `DELETE /api/v1/admin/announcements/<id>` | | Removes it |
| `PUT /api/v1/admin/home` | `admin-requests` `home` | The guest home page: name, welcome, colors, hidden topics, featured items. Answers with `admin-state` |
| `GET /api/v1/admin/messages`, `GET /api/v1/admin/messages-before/<n>` | | `admin-messages`: every message with its state, its reports and whether its phone is still known |
| `PUT /api/v1/admin/messages/<id>` | `visible` or `hidden` | Shows or hides it. Showing clears its reports |
| `DELETE /api/v1/admin/messages/<id>` | | Removes it and its replies |
| `DELETE /api/v1/admin/messages` | | Empties the board |
| `POST /api/v1/admin/stop-sender/<id>` | | The phone that wrote it can't post until a restart |
| `PUT /api/v1/admin/board` | off, read only or on; approve first; hours kept; longest message | The board's rules. Answers with `admin-state` |
| `POST /api/v1/admin/packages/scan` | | Looks at the card again |
| `PUT /api/v1/admin/packages/<id>` | public or private, manifest SHA-256 | Checks every file, then publishes. Or takes it back at once. |
| `DELETE /api/v1/admin/packages/<id>` | manifest SHA-256 | Deletes that version of the package from the card. Answers with `admin-state` |
| `GET /api/v1/admin/package-index/<id>` | | The package's `content-index`, at most 256 KiB, so the owner can see what it holds before publishing |
| `POST /api/v1/admin/incoming/<byte>` | Raw bytes of a `.lrpack` file from that position, `Content-Type: application/octet-stream`, at most 2 MiB | Adds a package from the owner's phone, see below. Answers with `admin-state` |
| `DELETE /api/v1/admin/incoming` | | Removes an unfinished or damaged upload. Answers with `admin-state` |
| `POST /api/v1/admin/firmware` | the update file | Checks and stores it in the other slot |
| `POST /api/v1/admin/firmware/activate` | version, passphrase | Restarts into it, with automatic return |
| `POST /api/v1/admin/selftest` | | Runs the checks and returns each result |
| `GET /api/v1/admin/report` | | Report without private data |
| `GET /api/v1/admin/log` | | The last 64 events |
| `PUT /api/v1/admin/passphrase` | old and new passphrase | Changes it, ends all other sessions |
| `POST /api/v1/admin/recovery-code` | passphrase | New code, the old one stops working |
| `POST /api/v1/admin/owner-wifi` | passphrase | New password for the owner's own Wi-Fi, said once. The Mini restarts and opens that Wi-Fi again |
| `POST /api/v1/admin/backup` | passphrase | Encrypted copy of the settings |
| `POST /api/v1/admin/restore` | passphrase, backup | Reads such a copy back |
| `POST /api/v1/admin/guest-mode` | | Closes the owner network and starts the hotspot |
| `POST /api/v1/admin/restart` | | Restarts |
| `POST /api/v1/admin/reset` | the word ERASE, passphrase | Erases the owner, keeps the card, shows the network for the next owner |

What each request answers when it worked: a change answers with the complete new `admin-state`, so the page never shows something that isn't stored. The exceptions are signing in and `recover` (`session`), `guest-access` (`guest-access`), `backup` (`settings-backup`), `recovery-code` (`recovery-code`), `selftest` (`selftest`), `report` (`diagnostic-report`), `log` (`event-log`), and the four requests that end the connection: `restart`, `guest-mode`, `firmware/activate` and `reset` answer with `accepted` first. The message routes answer with the first page of `admin-messages`.

### Message board

- Off until the owner turns it on. Guests can't set the Mini's clock; a message posted before the time is known gets it later.
- At most 48 messages. A name has up to 24 characters; a text up to 400 (the owner allows 80 to 400, 280 at first), 800 bytes and 12 line breaks. Request bodies from guests are at most 4096 bytes.
- Kept 1 to 720 hours, 48 at first. When all 48 places are used, a new message replaces the oldest expired one, else the oldest hidden, shown or waiting one.
- With "approve first", at most 16 messages wait; more are refused with `full`.
- Each phone may post 4 in a row, then one every 30 seconds; all phones together 20, then one every 15 seconds. Each phone may report 5 in a row, then one every 30 seconds.
- Answers never carry a phone's address. Which phone wrote what, and the stopped phones (up to 8), are kept in memory only and are gone after a restart.
- The settings backup holds the board's rules, not the messages. A factory reset removes both.

### Notices and the home page

- A notice has a level (`urgent`, `important` or `info`), a title of up to 80 characters and a text of up to 500, both in English with other languages added, and may have a source, a topic, `pinned`, a start and an end. At most 8 are kept.
- Guests get a notice from its start until its end. While the Mini doesn't know the time, a notice with a start stays hidden and one with an end stays shown. An end must be after the start.
- Urgent notices stand above every guest page. Important and pinned notices are also shown on the home page.
- The home page choices are plain text and fixed lists: a name of up to 40 characters, welcome words of up to 280 per language, one of three color sets, the topics hidden from the home page (search still finds their guides), and up to four featured built-in guides or published packages. No markup or scripts are accepted or run.
- Guests learn a featured package's ID only while that package is published.
- The settings backup holds the notices and the home page choices. A factory reset removes them.

### Packages on the card

- `admin-state` gives each package's publisher and date, and how many folders on the card can't be read as packages.
- Deleting needs the SHA-256 of the manifest that the owner saw, so a package that changed in between is left alone (`409 changed`). The approval goes first, then the folder is renamed to `.trash-<id>` and removed. Anything that couldn't be removed, for example after a power cut or because a phone was still reading a file, goes the next time the Mini looks at the card.
- Packages that depend on a deleted one stop working until it is back.

### A package from the owner's phone

The owner chooses a `.lrpack` file (see [CONTENT_FORMAT.md](CONTENT_FORMAT.md)). The page sends it in pieces of 512 KiB; the Mini takes up to 2 MiB in one request. Only one request writes at a time, and others wait their turn.

- Byte 0 starts a new upload, and that request must hold the whole head, manifest and signature. The Mini checks them first: the format, the names, the signature if there is one, that the same version isn't on the card already (`409 conflict`), and that there is room (`409 full`). A sixteenth of the card, at most 16 MiB, always stays free.
- Later requests continue exactly where the last one stopped (`409 changed` otherwise). `admin-state` says in `content.incoming` what has arrived: `partial` with `received` and `total`, `checking` with `checked_files` of `files`, or `damaged`.
- A lost connection, a pause or a restart keeps what arrived in the folder `.incoming` on the card, and the upload goes on from there. Starting a different upload replaces it.
- When every byte has arrived, the Mini reads each file back and compares its size and SHA-256. Only then does it put the package in place. An older version stays until that moment. The new one is private until the owner publishes it (`changed` if the older one was published).
- A file that doesn't match makes the upload `damaged`; nothing else on the card changes. The log records `package_received` or `package_damaged`.
- `409 busy` while a package is being checked, or while another upload or an update file is coming in.

Reserved for Command and not present in this version: enrollment and synchronization.

### Names that changed from the prototype's proposal

| Proposal | Now | Reason |
|---|---|---|
| `PUT admin/wifi` | `PUT admin/hotspot` | It never describes another Wi-Fi |
| `PATCH admin/packages/<id>` | `PUT` with the manifest's SHA-256 | Approval belongs to one exact version |
| `POST admin/firmware/stage` | `POST admin/firmware` and `activate` | Storing and starting are two decisions |
| `admin/ownership-transfer`, `admin/factory-reset` | `POST admin/reset` | One tested action, see D-17 |
| `admin/sync/mark`, `admin/enrollment` | none | They need Command |

## Life Raft Mini, USB serial

Text lines at 115200 baud over the chip's own USB. The Mini's lines start with `LIFERAFT ` and JSON. Everything else is ordinary log output, and a reader ignores it.

| Line to the Mini | Answer |
|---|---|
| `LIFERAFT? hello` | Product, version, board, short label, address, and whether it has an owner. No address means 192.168.50.1. Also sent once at start. |
| `LIFERAFT? owner-network` | Name and key of the owner network, only while that network is open |
| `LIFERAFT? open-owner-network` | Restarts into the owner network, like the 10 second button hold |

No line can change settings, sign in, or erase anything. The installer erases with Espressif's tool instead, after its own confirmation.

## Command and remote devices

The server side is built: `liferaft-command/docs/INTEGRATION.md` describes check-in 1. The exact form is in `liferaft-shared/schemas/check-in.json` and `check-in-answer.json`, and `liferaft-command/tests/contract.test.mjs` holds the real server to both. No Pi or Mini program checks in yet.

What stays fixed: the device starts the connection, it is off until the owner of the device turns it on, each device has its own key that can be revoked, actions carry a number and an expiry time, a device does each number once and acknowledges it itself, and there is no remote shell. Actions for a sleeping device wait for its next check-in. Without Command, everything on the device works as before.
