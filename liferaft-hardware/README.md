# Life Raft hardware

What each Life Raft product runs on, and how sure that is.

- **Seen**: the real device answered to this project's software.
- **From documents**: the maker says so. Nobody has checked it here.
- **Unknown**: not measured and not found. Never fill it with a guess.

## Devices

| | Mini, original ESP32 | Mini, XIAO ESP32-S3 Sense | Life Raft | Relay |
|---|---|---|---|---|
| Exact model | Unknown. Development board with a CP210x adapter. **Read the print on the board.** | Seeed XIAO ESP32-S3 Sense | Raspberry Pi 4, see the README of the hub | Heltec WiFi LoRa 32 V3 |
| Chip | ESP32 revision 3.1 (seen) | ESP32-S3 (from documents) | BCM2711 | ESP32-S3 with SX1262 (from documents) |
| Flash | 4 MiB (seen) | 8 MiB (from documents) | Memory card | Runs Meshtastic. Never flash it. |
| Extra memory | None used | 8 MB PSRAM (from documents) | | |
| Memory card slot | None assumed | Yes, on the Sense part, up to 32 GB with FAT (from documents) | Yes | No |
| Button used | None | The small BOOT button, pin 0 | | |
| Light used | None | None. It shares pin 21 with the card. | | |
| Battery reading | No | No. Software can't read it on this board. | | |
| USB cable | Data cable that fits the board | USB-C data cable | USB-C power supply | USB data cable |
| State | Emulator tested. Version 0.1.0-alpha.5 ran on a real board. | Emulator tested. Never on a real board. | Runs on a real Pi 4 | Recognized by the Pi. Sending not tested. |

A cable that only charges looks the same as a data cable. If no device appears on the PC, try another cable first.

The profiles that the firmware is built from are in `liferaft-mini/profiles/boards/`. They are the only place for pin numbers. What the installer refuses is in `liferaft-docs/DEVICE_COMPATIBILITY.md`.

## Files here

| File | Content |
|---|---|
| `WIRING.md` | Pins, and what can be connected |
| `POWER.md` | How to measure power and runtime, and the empty table for the results |
| `ENCLOSURE.md` | What a printed case must do, and what to measure first |

## Known problems

- The exact model of the original ESP32 board that was tried isn't known. Boards with this chip differ in size, pins and light.
- Seeed's own pages disagree about the Sense's sleep current. See `POWER.md`.

## Ideas for later, none started

| Idea | What it needs first |
|---|---|
| Card reader on the original ESP32 | The exact board, a free set of pins, a profile of its own |
| Button on the original ESP32 | The same |
| Battery reading | A board or a small circuit that can measure it, and a check against a meter |
| Small display | One e-paper or OLED model to begin with |
| Solar charging | A charging board made for it, and measured use over a day |
| Several Minis in one place | A test of three Minis on channels 1, 6 and 11 |
