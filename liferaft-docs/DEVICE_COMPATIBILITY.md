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

### What will fit on a configured Full Hub?

Open **Library** → **Add your own files** or **Your own files**. The
[upload allowance](CONTENT_STORAGE.md#find-the-usable-space) beside
“There is room for … more” already excludes the Hub’s 1 GB reserve.
Add up the actual sizes of new files you have permission to share.
Leave a margin for rounding and recheck the allowance after each file.

These are fictional upload budgets. Choose by the tasks guests need.

| Room shown | What to prioritize |
| --- | --- |
| 2 GB | Start with selected local PDFs and [lessons](LEARNING_RESOURCE_CHECK.md) in PDF or EPUB. Keep room for the next local update. |
| 20 GB | Start with the same files. If a complete Kiwix ZIM fits the remaining budget and the Hub has a reader, add it before optional media. [Test an article offline](GUEST_OFFLINE_CHECK.md#check-shared-extras). |

Plan a [regional PMTiles map](OFFLINE_STREET_MAPS.md#check-compatibility-before-loading)
and its search index separately in the Pi build. The upload picker accepts
neither PMTiles archives nor APKs. For [curated Android apps](APP_FILE_SHARING.md),
check the exact release, distribution channel and redistribution rights.
A catalog size or version cannot confirm the signer or compatibility with
an installed app. Check actual room again after any build change.

## Relay

Check which device runs Life Raft and which carries radio messages.
A USB connection alone cannot establish board or firmware compatibility.

| Role | Hardware or software | What has been checked |
| --- | --- | --- |
| Mini hotspot | [Original ESP32 profile](#life-raft-mini) | Standard Classic Mini firmware excludes radios and display boards. The XIAO ESP32-S3 Sense uses a separate profile. |
| Companion radio on a Full Hub | Heltec WiFi LoRa 32 V3 with Meshtastic 2.7.26 | A real Hub recognized it. Sending was not tested. |
| Other Meshtastic companions | Other boards | Not tried here. |
| Direct LoRa experiment | V3-style boards | See the [mesh radio bench trial](https://liferaft.page/mesh/) for experimental requirements. This separate build is outside the Classic Mini release. |

The Heltec recognition result applies only to the listed Meshtastic setup.
It does not establish MeshCore compatibility, radio range or message delivery.

### Android with Heltec radios (bench test only)

Two Heltec V3-class radios reported firmware `2.8.4.87f925f`. The exact
flashed images were not verified by hash. In a private QA build on a Samsung
phone, directed messages worked both ways. The peer received the test
message exactly once. Concurrent local Wi-Fi HTTP requests succeeded in
both runs (24/24 and 28/28). Bluetooth Low Energy (BLE) reconnected.

**If delivery stops**, check whether another serial client is using the
radio. In this test, closing the competing test session restored delivery.

**Delivery status:** In a later synthetic test, the radio reported valid
delivery proof, but Android did not accept it for display.
A subsequent LR44 test used a separate Android QA build on the Samsung
with both Heltec radios and Wi-Fi active. The phone displayed a direct
message and sent a reply, which the peer radio independently received.
The phone accepted the matching acknowledgment after 3.17 seconds and
displayed “Your radio reports an acknowledgment. Receipt by the other
radio is unverified.” All six concurrent requests to the local library
returned HTTP 200. Reconnecting cleared the prior message, diagnostics
and reply controls. The public release is still pending.
A relay or acknowledgement (ACK) alone cannot confirm delivery to a
particular recipient. Radio delivery proof cannot show that a person read
the message.
