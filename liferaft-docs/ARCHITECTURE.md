# Architecture

How the parts fit together. The formats are in `DEVICE_PROTOCOL.md`.

```text
 guest phone ──Wi-Fi──► Life Raft (Raspberry Pi 4)  ── USB ── Relay radio
 guest phone ──Wi-Fi──► Life Raft Mini (ESP32)
 owner's PC  ──USB────► Installer ──► Mini, or over the local network ──► Pi
                         Command (optional) ◄── devices call it, never the other way
```

Every product works alone. Nothing needs the internet, an account or Command.

## Mini

| Layer | Folder | Runs also on a PC |
|---|---|---|
| Pages, English and Spanish | `liferaft-mini/frontend` | Yes, against a pretend Mini |
| Rules, storage format, answers | `liferaft-mini/firmware/components` in plain C | Yes, with memory checks and random input |
| Wi-Fi, web server, flash, sleep | `liferaft-mini/firmware/main` | Only in the emulator |
| Pins, flash, memory | `liferaft-mini/profiles` | Checked by tests |

- The guest network and the owner network never run at the same time. The server refuses owner requests on the guest network. Hiding a button is never the protection.
- Two places for the program. A new version has to prove itself, otherwise the old one comes back.
- One address for all builds, in `profiles/network.json`.

## Installer

A small server that only this PC can reach, a page in Edge or Chrome, and Espressif's own tool for the board.

## Raspberry Pi

A program in Rust with its own image for the memory card. In the public source it is the folder `liferaft-pi`, with its own README.
