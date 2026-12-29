# Device compatibility

What each program may be installed on. The USB adapter never tells which chip a board has: a CP210x or CH340 sits on many different boards.

## Life Raft Mini

| Profile | Chip | Flash | Extra memory | Status | Limits |
|---|---|---|---|---|---|
| `esp32-classic-4mb` | Original ESP32, revision 3.0 or newer | 4 MiB | None needed, none used | Emulator tested. An older version was started on one real board. | No card slot, no button, no light, no battery reading, because no pin is known on an unknown board |
| `xiao-esp32s3-sense` | ESP32-S3 | 8 MiB | 8 MB PSRAM | Emulator tested, never on a real board | Card slot and pins come from Seeed's documents |

Refused by the installer: ESP32 before revision 3, less than 4 MiB of flash, boards with flash encryption or secure boot switched on, ESP32-S2, C3, C6, H2, and any chip that doesn't answer clearly.

The two programs are separate builds with a mark inside. The Mini refuses an update made for the other board, and the installer refuses to write it.

### The original ESP32 without extra memory

Measured in the emulator with 52 KB held back for Wi-Fi, which stands for the real board only roughly:

| | Before | Now |
|---|---|---|
| Free inside memory at rest | 38 KB | 59 KB |
| Lowest during 12 phones at once and 9 silent connections | 2.4 KB | 26.9 KB |
| Least space left on any task's stack | 1.9 KB | 1.9 KB |

What was changed: smaller stacks for the main and web tasks (measured first), no download workers without a card slot, fewer Wi-Fi buffers and at most 20 TCP connections. The self-test shows the numbers of the real board to the owner.

## Life Raft

Raspberry Pi 4 only. See the [Full Hub source guide for preparing a memory card](../liferaft-pi/README.md#put-it-on-a-memory-card). Card preparation is experimental.

## Relay

| Device | Status |
|---|---|
| Heltec WiFi LoRa 32 V3, Meshtastic 2.7.26 | Recognized by a real hub. Sending not tested. |
| Others with Meshtastic | Not tried |
