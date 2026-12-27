# Life Raft Mini 0.1.4 candidate · lab 27

[Installer preview](https://liferaft-aop.pages.dev/flash/v3/) · [Companion diagnostics](https://liferaft-aop.pages.dev/flash/companion/) · [Mesh overview](https://liferaft.page/mesh/)

Experimental source only. The V3 installer requires a publisher-signed six-file package. This prerelease provides no flashable firmware. The classic Mini installer is unchanged.

## Network selection

| Admin selection | Current behavior |
| --- | --- |
| Life Raft Wi-Fi | ESP-NOW between Minis, with optional public chat, shared cards and short guides. |
| Life Raft LoRa | Direct one-hop public text. Owners confirm US operation with a 915 MHz antenna attached. Both phones stay on local Wi-Fi. |
| Meshtastic, MeshCore, Reticulum / RNode | A disconnected companion selection pauses native sharing, clears shared state and blocks guest cross-network posts. The selection clears on reboot. Sharing stays off. |

Switching between Life Raft paths requires no reflash. Life Raft does not transmit native Meshtastic, MeshCore or Reticulum messages. The separate browser checker sends one USB identification request to a device already running the chosen firmware. It checks a Meshtastic configuration completion nonce, a MeshCore device information response or an RNode KISS detect response. These exchanges can return sensitive local data. The checker does not display, persist or upload that data. Only simulated protocol replies have been tested.

Upstream references include [Meshtastic protobufs](https://github.com/meshtastic/protobufs/blob/master/meshtastic/mesh.proto), [MeshCore companion protocol](https://github.com/meshcore-dev/MeshCore/blob/main/docs/companion_protocol.md) and [Reticulum RNode](https://github.com/markqvist/Reticulum/blob/master/RNS/Interfaces/RNodeInterface.py).

## Bench results

Two V3-profile boards passed 8 MB blank scans, four segment writes with byte readback and physical startup as heltec-v3-us915-8mb. The installer ran through a local serial adapter with development signatures. One fast read stopped before writing with a short frame. The board passed a fresh scan with a larger receive buffer at 460800 baud. The preview uses 460800 baud. Full browser USB installation and physical interruption recovery are pending.

Each owner API accepted all three companion selections and rejected conflicts and unknown names. A Samsung on Mini A and Fire tablet on Mini B verified disconnected guest behavior over real hotspot HTTP. After returning to direct LoRa, a 120-byte post and linked reply crossed the two radios. Both rejected immediate retries. Each recorded one transmit completion and one valid receive with zero CRC errors and timeouts. Switching back to Wi-Fi passed two exchanges and 40 interleaved reads. English and Spanish browser tests ran separately.

The direct channel expires after one hour and allows one 120-byte post per minute per board. Nearby listeners can read or imitate public messages. Delivery is unconfirmed. No distance, private messaging, emergency delivery, V4 or native interoperability claim.

## Reproduce the source

Extract the [named Mini 0.1.3 source asset](https://github.com/LifeRaftProject/liferaft-public/releases/download/mini-0.1.3/LifeRaft-Mini-0.1.3-source.zip) beside this README. Its SHA-256 is `8aeebd379e7cbcc522cca9be5e6ee99271954687786d75bcf23f2b0e6132d97e`. Start with a clean copy. The patch is cumulative and includes the Semtech license. The automatic GitHub archive does not replace this base.

```sh
git apply --check Mini-Cross-Mesh.patch
git apply Mini-Cross-Mesh.patch
node install.test.mjs
node protocol.test.mjs
node tests/ui.cjs
f=liferaft-mini/firmware
gcc -Wall -Wextra -fsanitize=address,undefined -Itests/mock -I$f/main -I$f/components/portal -I$f/main/sx126x tests/radio-test.c $f/main/sx126x/sx126x.c -l:libcrypto.so.3 -o radio-test
./radio-test
```

Use Node 22, Playwright and Chrome, Linux GCC and OpenSSL 3. The website delta Site27.patch applies separately to the Site26 deployment. Tests use generated fixture keys. The browser trusts only its pinned publisher key. A valid install requires a signed manifest, detached signature and all four binaries. The loader checks for a blank device and writes the bootloader last. Do not erase a working installation to run this test.

The mesh-s3 candidate uses the V3 profile. The two optional build markers in firmware/main are lab-sx-probe and lab-v3-us915. Both are excluded from this patch. No radio transmission is enabled by default. The 8 MB profile alone cannot establish wiring, band or antenna. Hardware qualification, independent release signing review, OTA rollback, regulatory review and native companion testing remain open.
