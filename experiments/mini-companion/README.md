# Life Raft desktop companion · Lab 28

Choose one transport per process. This experimental Python tool leaves your Mini installed. It does not give the SX1262 inside Mini 0.1.4 three new radio protocols. It runs separately from the guest portal, has no automatic forwarding, and never flashes hardware. Stop the process before changing modes.

| Mode | Required connection | Evidence |
| --- | --- | --- |
| Meshtastic | A radio already running Meshtastic on its own serial port | [Python SDK](https://python.meshtastic.org/) outbound protobuf and receive topic with fixtures |
| MeshCore | A USB companion already running MeshCore | [MeshCore SDK](https://github.com/meshcore-dev/meshcore_py) outbound channel command and incoming binary event with fixtures |
| Reticulum | An explicit [Reticulum configuration](https://reticulum.network/manual/interfaces.html) with a reachable LXMF peer. RNode is optional | Direct signed messages and delivery callbacks on two loopback TCP peers |

No native radio interoperability or range claim. The earlier [Lab 27 Mini firmware work](https://github.com/LifeRaftProject/liferaft-public/releases/tag/mini-mesh-lab.27) covers Life Raft Wi-Fi and direct LoRa only. Never point the serial tool at a Mini or an unidentified port.

## Try it locally

Use Python 3.12 in a separate virtual environment. Install the dependencies from PyPI while connected. The two tests use synthetic messages and need no radios.

```sh
python -m pip install -r requirements.txt
python test_radios.py
python test_pair.py
```

The second test creates temporary identities. First announcements can take several minutes. A timeout is inconclusive. For sustained use keep one private home and configuration per identity. Restrict file permissions to your account. The home contains an unencrypted identity key and protocol state. Treat terminal output as private.

## Select a network

Run just one example, replacing placeholders. Close other apps using the device. Opening a serial port can reset the attached radio. MeshCore auto-fetch consumes queued messages, including messages this tool filters out. Use a dedicated test device.

```sh
python companion.py meshtastic --port YOUR_PORT --channel 2
python companion.py meshcore --port YOUR_PORT --channel 2
python companion.py reticulum --config YOUR_CONFIG_DIRECTORY --home YOUR_PRIVATE_DIRECTORY
```

Reticulum requires an existing file named `config` inside the selected configuration directory. The first launch reports your LXMF address. Exchange addresses independently, quit, and restart with `--peer THEIR_32_HEX_ADDRESS`. Only signed messages from that peer to your address are displayed. A session remembers the last 512 accepted message hashes. Without a peer, messages are ignored.

Application sends and explicit announcements require adding `--allow-send` on startup. Radio firmware and transport layers can still exchange background traffic. Confirm the channel, permissions, antenna and regional settings first. Radio messages are **channel broadcasts** and channel numbers are local to each device. Treat all text as untrusted and potentially public.

Enter one JSON object per line after ready. Use plain printable text up to 120 UTF-8 bytes. Allow at least four seconds between operations that transmit, and respect any longer local airtime limits.

- `{"announce":true}` requests a Reticulum announcement. It may still be preparing when acknowledged.
- `{"status":true}` checks the Reticulum path and identity cache without requesting a route.
- `{"send":"Practice message"}` submits text to the chosen channel or LXMF destination.
- `{"quit":true}` exits. Wait for delivery before quitting.

Only an LXMF delivered event with the matching message ID confirms protocol delivery. Submission, radio acceptance and path availability cannot confirm receipt. A failure or silence may leave delivery unknown. Verify before retrying. Never rely on these experiments for urgent communication.

## V3 installation

[Save the offline installer preview](https://liferaft-aop.pages.dev/flash/v3/) and its separate setup helper while online. The installer checks a publisher-signed six-file package locally. Firmware is pending review and signing. Keep existing boards intact. The offline preview is for a blank 8 MB V3 only.

## Bench record

On December 27, 2026 the Samsung and Fire each opened their own Mini 0.1.4 guest portal over Wi-Fi. A temporary USB test harness submitted synthetic text from each Android device in turn, then read it on the other. The two desktop LXMF peers checked signatures and matched delivery IDs in both directions. Both Mini public channels stayed off with zero messages throughout. USB endpoints were removed. This was a transport test with Android shell clients. It did not exercise a mobile messaging screen or an over-the-air RNode link.
