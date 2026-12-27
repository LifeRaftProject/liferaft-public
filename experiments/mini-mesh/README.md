# Life Raft Mini · direct messaging lab 26

[Simulate two Minis](https://liferaft.page/demo/#cross) · [Radio overview](https://liferaft.page/mesh/)

Each person joins a nearby Mini hotspot over Wi-Fi and opens the guest page. Ordinary board posts stay local. For public messages, both owners enable open posting without approval, mesh and cross-Mini chat, then choose the same transport. Use Cross-Mini messages to send a short post or reply. The chat window closes after one hour. Return to owner mode or turn off posting to stop sharing.

- Wi-Fi uses ESP-NOW between boards. Use this mode for public cards, guide catalogs and requested short guide transfers. Multi-hop guide tests use simulated nodes.
- Direct LoRa replaces ESP-NOW forwarding while selected. The hotspot stays up. One hop, one attempt, at most one 120-byte text per board per minute. No files, acknowledgements, Internet access, Meshtastic, MeshCore or Reticulum bridge.
- Anyone listening may read or imitate messages. Use fictional or public information only. A locally displayed message does not guarantee reception. Never rely on this for emergency delivery.

## Installer readiness

The [USB check](https://liferaft-aop.pages.dev/flash/radio/) restarts a CP210x board and reads the chip, protection state and capacity. It performs no flash writes. Both real boards passed using the same JavaScript loader over a local serial adapter. Browser page loading and negative cases were tested separately. Run node tests.mjs here for the candidate and ten refusal cases. The web installer still accepts only the classic board. A signed S3 release, recovery exercise, field qualification and radio review remain outstanding.

Enabling direct LoRa requires explicit US and 915 MHz antenna confirmation. Requests missing it or setting it false failed on both devices. The guest page uses a server-reported cooldown. Immediate repeat posts were rejected on both boards. A 120-byte post crossed the radio link. Both boards switched back to ESP-NOW without reflashing and exchanged two Wi-Fi posts and replies around 40 interleaved guest reads. An owner Wi-Fi timeout interrupted cleanup after the exchanges. A fresh setup and moderation test then restored guest mode on both boards with chat off and mesh enabled.

## Bench evidence

Two ESP32-S3 boards with 8 MB embedded flash, CP210x USB and responding SX126x radios matched the V3 profile. United States bench, both 915 MHz antennas connected. Requested settings were 915 MHz, 500 kHz, SF7, 4/5, CRC and −9 dBm. No calibrated power or range measurement.

A Samsung phone joined A and a Fire tablet joined B. An automated test made HTTP requests from the Android devices over their respective hotspots. The Wi-Fi control post sent three times from A never appeared on LoRa-only B. With both set to direct LoRa, the test checked radio interrupts and matched message IDs, text and reply linkage.

| Path | Result | Receiver RSSI | SNR |
| --- | --- | --- | --- |
| Samsung → A → B → Fire | Post received once | −36 dBm | 13 dB |
| Fire → B → A → Samsung | Reply received once | −40 dBm | 13 dB |

Each board recorded one transmit completion, one valid receive, zero timeouts and zero CRC errors. Local posts stayed local. Enabling moderation disabled chat. This is one bench round trip. Browser rendering was tested separately. Outdoor range, iOS, V4 hardware, congestion, radio compliance and public installer qualification remain open.

## Source and tests

This cumulative patch requires the [named Mini 0.1.3 source asset](https://github.com/LifeRaftProject/liferaft-public/releases/download/mini-0.1.3/LifeRaft-Mini-0.1.3-source.zip) with SHA-256 `8aeebd379e7cbcc522cca9be5e6ee99271954687786d75bcf23f2b0e6132d97e`. Extract it beside this README so this directory contains liferaft-mini/. Use a clean copy. The automatic GitHub archive alone does not supply this base.

```sh
git apply --check Mini-Cross-Mesh.patch
git apply Mini-Cross-Mesh.patch
f=liferaft-mini/firmware
gcc -Wall -Wextra -fsanitize=address,undefined -Itests/mock -I$f/main -I$f/components/portal -I$f/main/sx126x tests/radio-test.c $f/main/sx126x/sx126x.c -l:libcrypto.so.3 -o radio-test
./radio-test
node tests/ui.cjs
```

Host tests need Linux GCC, OpenSSL 3, and Node with Playwright and Chrome. The virtual SPI test runs without a radio. The Semtech driver license is included in the patch. Site26.patch is a separate website delta against the Site25 deployment.

Radio support is gated at build time. The ESP32-S3 mesh-s3 lab profile uses the esp32s3-uart-8mb board configuration. Only a dedicated V3 bench build used both empty markers in firmware/main, lab-sx-probe for the driver and lab-v3-us915 for the channel. Neither marker is distributed. Verify board wiring, antenna, permitted settings and local requirements before any RF test. Do not enable on V4 or unidentified hardware. No flash image or signing key is provided. Installing standard Mini 0.1.3 does not install this experiment.
