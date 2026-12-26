# Life Raft Mini development versions

## 0.1.0-alpha.14 · December 26, 2026

Drawings on 18 steps of the guides around the home: cleaning and boiling water, keeping the fridge closed, generators, smoke and hot doors, tornadoes, earthquakes, floods, lightning, packing to leave, sealing a room and texting instead of calling.

## 0.1.0-alpha.13 · December 26, 2026

Drawings on the first aid steps: 35 of them, drawn for Life Raft, with no words so they work in every language, and each described for screen readers. Some move, such as the pushes of CPR, and can be paused; on a phone that asks for less movement they start still. The page that works without scripts has them too. Nobody trained in first aid has checked them yet.

## 0.1.0-alpha.12 · December 26, 2026

Supplies and notes for the owner, on a new "Supplies" page. Supplies are counted with a unit and how much is used a day, one tap adds or takes one, and the page says about how long each will last from when it was counted. Notes keep what happened, newest first, can be saved as a text file, and the oldest goes when 24 are full. Both stay on the Mini, only the owner sees them, and a factory reset erases them.

## 0.1.0-alpha.11 · December 26, 2026

"Are you OK?": a guest tells the owner that they're OK or need help, with a name and a short note. Only the owner sees the answers, who needs help comes first, and they are forgotten after 7 days. It is on unless the owner turns it off, and it says that it does not call for help. "Find each other": a card to fill in before people separate, kept only on the phone. The home page choices can hide it.

## 0.1.0-alpha.10 · December 26, 2026

Emergency checklists on the guest page: eleven lists in English and Spanish, each with Now, Next and Later steps to tick, adapted from the hub's lists with their sources. A guest's ticks stay on that phone. Every page ends with the version, a "What's new" page (`changes.html`, from `content/changes.js`) and the project's GitHub address, which is not published yet. On a Mini without a memory card the Maps page says so. Tested on this computer and in the emulator, not yet on a real board or phone.

## 0.1.0-alpha.9 · December 26, 2026

The first build of the work below to be installed. 0.1.0-alpha.8 was only a development number.

A message board on the guest page, off until the owner turns it on. Guests post, reply and report. The owner can make messages wait for approval, hide or delete them, stop a phone until a restart, empty the board and save a copy. It is not for emergencies and nothing leaves the Wi-Fi: the Mini has no mesh radio. Tested on this computer and in the emulator, not yet on a real board or phone.

Notices can be urgent, important or ordinary, with a topic, a start and an end, a pin and a preview. The owner can name the guest home page, write welcome words, choose one of three color sets, hide topics and put up to four guides or packages first. Urgent notices now stand above every page. Tested on this computer and in the emulator, not yet on a real board or phone.

The owner's Content page shows the space on the card, what each package holds (publisher, languages, maps, licences) and lets the owner delete a package from the card after a warning. Tested on this computer and in the emulator, not yet with a real card.

The owner can add a package from their phone: choose a `.lrpack` file on the Content page. It arrives in pieces, can be paused, and goes on after a lost connection or a restart. The Mini reads back and checks every file before it replaces anything, and the package stays private until published. `liferaft-shared/tools/make-lrpack.js` makes such a file from a package folder. Tested on this computer and in the emulator, not yet on a real board, card or phone.

For every country: the owner can choose any country at the first start and in the administration, and a number is suggested only where one number reaches every service. The guide for poisoning names no country any more. The development tools find their folders by themselves.

## 0.1.0-alpha.7 · December 25, 2026

Not tried on a real board. The owner can make a new password for the owner Wi-Fi under Security, with the passphrase. It is shown once, and the USB cable shows it again. Guests can read how this Wi-Fi works, in both languages. The server no longer says that it runs when there was no memory for its task. An older version that finds the new log entry clears its log and keeps everything else.

## 0.1.0-alpha.6 · December 25, 2026

Not tried on a real board. Replaces `esp_http_server` with the single-task nonblocking `lr_serve` HTTP/1.1 server shared identically between portable host sanitizer tests and ESP-IDF/lwIP on both `esp32-classic-4mb` and `xiao-esp32s3-sense`. Slow headers, zero-window slow readers, idle preconnect sockets, interrupted OTA uploads, slow SD card reads, and memory pressure no longer block other guests or USB owner commands; `DELETE /api/v1/admin/session` revokes sessions immediately even while another request body is in flight.

## 0.1.0-alpha.5 · December 25, 2026

Tried on one real board, an original ESP32. Passed the full emulator run, 201 of 201, on both boards. Two power modes more: balanced (less radio power) and daily hours. The owner Wi-Fi can open by itself once a day. The new settings have a record of their own, so an older version keeps the owner and finds "always on". Guides: the head position for a baby's breaths, a spelling alphabet with Morse code, Spanish pages for 13 sources.

## 0.1.0-alpha.4 · December 25, 2026

Not tried on a real board. Address 192.168.219.1, owner Wi-Fi by three quick starts, silent connections make way only when needed, ten times the spare memory on the original ESP32. After an update from alpha.1, open http://liferaft/ and sign in again. A bookmark with the old number stops working.

## 0.1.0-alpha.1 · December 24, 2026

Experimental original ESP32 revision 3 with 4 MiB flash and XIAO ESP32-S3 Sense with 8 MiB flash have separate bootloaders, partitions and applications. The classic profile uses UART and timer wake without assuming peripheral wiring. Check each board before choosing a profile.

The server limits idle connections. The updater waits for the bootloader to accept a trial before recording success and drains rejected uploads within a time limit. Verify real Wi-Fi latency, slow clients, power interruption and recovery separately.

Local rebuilds share a development version. Record the build log and hashes before any hardware test. A same-version upload is expected to fail. Assign a new version before publishing or deploying an upgrade.

## Emulator fixtures

0.1.0-alpha.9001 intentionally fails to start. 0.1.0-alpha.9002 exercises successful confirmation and rejection of a repeat upload. The foreign-key fixture exercises signature rejection. Keep all three out of installation packages.

The numbers 0.1.0-alpha.2 and 0.1.0-alpha.3 were used for these files before and are never used again.
