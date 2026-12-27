# Radio trials and deployment decisions

These are proposed trials. There is no new radio driver or supported device in this preview. Use the [board inventory](../liferaft-hardware/README.md) and [compatibility matrix](../liferaft-docs/DEVICE_COMPATIBILITY.md) to identify the exact revision before testing. The project records Heltec WiFi LoRa 32 V3 as a Relay. Keep the existing radio intact.

## Transport decisions

| Design | Meshtastic | MeshCore | Reason and next decision |
| --- | --- | --- | --- |
| Full hub plus separate USB Relay | Continue qualifying the existing serial workflow | Qualify on a separate serial companion board | Avoid changing Mini. Compare settings, reconnects, actual peer receipts and recovery for each protocol separately. |
| Separate Mini and Heltec over UART | Defer until serial evidence and electrical review | Defer until serial companion evidence and electrical review | Two boards add cabling and power demand. Confirm voltage, available pins, debug port conflicts, serial framing and independent power recovery on exact revisions. |
| Mini and radio on one Heltec V3 | Defer | Defer | No reviewed combined image or flash layout. Both need a board-specific build, memory measurements and recovery test before even a limited release. No claim that the radio firmware hosts the portal. |
| BLE companion | Defer until a serial baseline | First proposed BLE trial on a spare Heltec V3 only if exact firmware supports companion BLE | Require visible owner pairing, cancellation and revocation. Keep radio text and peer identity out of diagnostic exports. Never pair in the background. |

Use a spare board and an approved test session. Record the board revision, firmware role and version, memory before and during activity, usable flash and storage, purchase and accessory costs, boot and reconnect times, sustained watts and maximum draw. Compare guest page latency and disconnects using the same two test phones and the same sequence of local guide searches. Compare runtime at the same usable Wh and with the same radio duty cycle. Unknown measurements stay blank. Any failed backup or recovery check blocks promotion.

For each protocol record detection, settings backup verification, queue acceptance, local transmit status, peer receipt and acknowledgement separately. Require independent peer confirmation for delivery. Test absent peer and reconnect behavior. Record an unsupported outcome as unavailable. For Bluetooth, compare radio disabled, paired idle and active. Check reconnect after restart, no automatic pairing after forget, continued guest access and no automatic USB fallback that duplicates a request. No live transmissions are part of this package.

## Suggested order for further trials

These ranks reflect product priorities, not verified coverage or legal clearance. Check local rules, hardware support, operating privileges and redistribution terms for each deployment. Defer any transmitting path pending that review.

| Order | Candidate | First useful region or audience | Hardware and offline test | Cost and upkeep questions |
| --- | --- | --- | --- | --- |
| 1 | Weather bulletins | Areas with a verified local broadcast | Receive-only receiver or RTL-SDR experiment. Replay fictional notices first. | Measure continuous listening watts and confirm regional codes, station coverage and decoder maintenance. |
| 2 | APRS | Communities with active local participants | Receive-only sample packets, no internet feed assumed | Check receiver cost, packet parsing, operating privileges and location privacy. |
| 3 | AIS and ADS-B | Coastal or aviation-specific deployments | Evaluate each receive-only feed independently using sample data | Measure antenna requirements and power. Review data-use rules and limit retention before any position display. |
| 4 | CB, FRS and GMRS | Areas with established local radio plans | Offline reference cards only | Local review and revision dates are required. No control or transmit features. |
| 5 | Amateur CAT, Winlink | Teams with qualified operators | Evaluate read-only equipment status separately from message exchange | Verify exact hardware and operating permissions. Measure idle and active power and budget for driver updates. |
| 6 | Reticulum/LXMF and satellite messengers | Teams already equipped for a specific transport | Start with simulated receipts and an availability indicator | Check local routing, service dependencies, vendor terms, subscriptions and battery draw. |

The offline kit's weather practice uses a fixed fictional source, area, identifier and expiry. It exercises duplicate suppression, loss of reception, history and acknowledgment. It does not decode broadcasts, produce alarms or confirm field reception.
