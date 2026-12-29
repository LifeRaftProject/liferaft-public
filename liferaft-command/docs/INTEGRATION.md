# How a device connects to Command (check-in 1)

Server-side tests use pretend devices (`tests/pretend.mjs`). The [source notes](SCREENS.md) describe optional wired LAN check-in in Pi 2.0.0-beta.7 preview source. Released Mini firmware does not provide this check-in. Check-in remains unverified on physical Pi and Mini hardware. Nothing here changes what a device does without Command.

The exact form of both messages: `liferaft-shared/schemas/check-in.json` and `check-in-answer.json`.

The device always begins. Command never opens a connection to a device, and there is no remote shell. Requests are `POST` with `Content-Type: application/json` to `/api/v1/…`, on the device port (4318 by default when it is on) or on the main address.

## Signatures
A device has its own Ed25519 key, made on the device, never exported. For every request except the claim it sends
- `X-Life-Raft-Device`: its number (not for `enrollment/claimed`)
- `X-Life-Raft-Signature`: base64 of the signature over the UTF-8 text `liferaft-PURPOSE-v1`, a line feed, and the exact bytes of the body. PURPOSE is `claim`, `checkin`, `manifest` or `file`.

Answers to `checkin` and `manifest` carry the same header, made with the key of the server over `liferaft-checkin-answer-v1` or `liferaft-manifest-answer-v1`, a line feed, and the exact bytes. The device keeps the server's key from its approval and ignores an answer that doesn't fit. The answer repeats the counter of the request.

## Adding a device
1. The owner makes a code (number and code, ten minutes, once). It is given to the device by hand or as a QR code: `{"id": …, "code": …, "server": …}`. `server` is the SHA-256 of the DER key of the server as hex. The device refuses a `server_key` that doesn't fit it, so another computer in the home network can't pretend to be Command.
2. `enrollment/claim`: `token_id`, `pairing_code`, `public_key` (base64 DER SPKI), `signature` over the lines `liferaft-command-v1`, token_id, pairing_code, `Pi` or `Mini`, joined by line feeds without one at the end. 202 only means that the key waits.
3. The device shows the SHA-256 of the DER key as hex. The owner compares it and approves.
4. `enrollment/claimed` with `{"token_id": …}`, purpose `claim`: `waiting`, or `approved` with `device_id` and `server_key`.

A device asks its own owner before it uses a code. Removing access in Command never erases or locks the device.

## Check-in: `device/checkin`
```json
{ "schema": "liferaft.checkin/1", "counter": 42, "clock": { "unix": null, "quality": "unverified" }, "next_seconds": 3600, "sleeping": true,
  "status": { "firmware": "0.1.0-alpha.7", "board": "esp32-classic-4mb", "content_version": null, "supports": ["self_test"], "languages": ["en", "es"],
    "battery": { "percent": null, "state": "unknown" }, "undervoltage": null, "storage": null, "selftest": null, "backup": null, "restore_tested": null, "radio": null, "guest_wifi": null, "returned_update": null },
  "acks": [ { "id": "…", "state": "done", "detail": "" } ] }
```
- `counter` only goes up and survives a restart (reserve numbers ahead, to spare the flash). A used number gets 409 and changes nothing; the last one is in `field_errors.counter`.
- `null` means that the device doesn't know. It is never shown as good. A board without a battery sensor sends `percent: null`.
- `sleeping` with `next_seconds` announces a planned sleep. Command waits a quarter of that time longer before it says that the device is missing.
- No names, messages, places, passwords, addresses or guest counts. Unknown fields are refused.

The answer: `{ "schema": "liferaft.checkin-answer/1", "counter": 42, "server_time": …, "actions": [ { "id", "type", "params", "expires_in" } ] }`.

## Actions
Types: `refresh_status`, `self_test`, `save_backup`, `sync_content`, `publish_notice`, `power_mode`, `guest_wifi`, `restart`, `stage_update`, `start_update`. A device lists in `supports` what it can do, and its owner decides on the device what is allowed. There is no factory reset, no password change and no radio message.

States: `queued` → `sent` → `accepted` → `done`, `failed` or `refused`; also `cancelled` (only before it was handed over) and `expired`. An action is handed over at most five times until the device answers. **The device keeps the last 32 numbers and does each number once.** It answers `accepted` before something that ends the connection, and the result after it. `expires_in` counts from the arrival; the device's own clock isn't needed.

`stage_update` names a version and a SHA-256. The device still checks the product, the board, the signature and that the version isn't older, as always.

## Files
While a `sync_content` is open: `device/manifest` with `profile_id`, then `device/file` with `profile_id` and `file_id`. The device checks size and SHA-256 before it uses a file. Without https, private files are left out of the list.

## Decision D-15 & Future Owner-Approved Mini Management Approaches
**Life Raft Mini operates strictly as a standalone Wi-Fi Access Point (`AP-only`) and does not join home or external Wi-Fi networks.** Command respects that unconditionally: Mini firmware contains no background home-Wi-Fi client, no cloud callback, and no hidden management channel.

Because Mini does not connect directly to a home LAN router, future owner-approved Mini integration with Command must preserve offline independence and explicit local owner consent through one of three architectures:
1. **Direct Local Hotspot Administration (Works Today)**: The owner joins Mini's Wi-Fi hotspot (`http://liferaft/` or `http://192.168.50.1/admin.html`) to check battery/storage health, post announcements, adjust power profiles, and manage content packages directly on the device without Command.
2. **USB Serial Owner Management via Unified Installer (Works Today / Expandable)**: When Mini is plugged into the owner's PC over USB for charging or updates, `Install Life Raft.cmd` communicates over the local USB serial owner channel. An optional opt-in "Sync status with local Command" button in the Installer can relay a signed `liferaft.checkin/1` report and fetch queued approved content/updates while physically cabled, with zero Wi-Fi architecture changes.
3. **Optional Owner-Approved Gateway-Assisted Check-In (Future Opt-In)**: A wired Life Raft Pi (which already has both Ethernet to the home LAN and a Wi-Fi radio, or a USB port when a Mini is plugged into the Pi for charging) could act as an explicit, owner-authorized local bridge—forwarding only Mini's signed `liferaft.checkin/1` envelope when the owner plugs Mini into the Pi via USB. Because Ed25519 signatures bind every check-in and server response end-to-end between Mini's key and Command's key, an intermediary bridge cannot forge actions, and Mini remains 100% functional standalone whenever disconnected.

## Later, separately
A short status over LoRa would be another, optional path. It is not part of this and nothing receives it yet.
