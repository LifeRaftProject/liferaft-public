# Life Raft · Offline review and guide references preview 11

- [Depot review](https://github.com/LifeRaftProject/liferaft-public/blob/p0-preview.11/liferaft-depot/README.md) checks approved, signed LRPACK01 archives against their signed catalog, inner manifests and individual file hashes. Owners can record and roll back a reviewed selection. This is separate from installing or serving files.
- [Guide lookup](https://github.com/LifeRaftProject/liferaft-public/blob/p0-preview.11/liferaft-intelligence/README.md) reopens complete pinned source sections in English or Spanish. All 122 references matched their original guides. No network, generated advice or inference required.
- The advisory.js worksheet accepts owner-supplied battery thresholds. Unknown, old or invalid samples and manual override clear suggestions. A fresh sample between thresholds can retain a prior suggestion during the same boot. No automatic action is taken.

## Included from preview 10

[Guest Wi-Fi help for existing devices](https://github.com/LifeRaftProject/liferaft-public/blob/p0-preview.10/liferaft-preview/GUEST-WIFI.md) · New classic Mini setup profiles for [open Wi-Fi](https://raw.githubusercontent.com/LifeRaftProject/liferaft-public/p0-preview.10/liferaft-preview/mini-open.yaml) or [generated guest password](https://raw.githubusercontent.com/LifeRaftProject/liferaft-public/p0-preview.10/liferaft-preview/mini-password.yaml). Both import through Mini 0.1.3 setup in simulation. Leave private owner networks protected. Open guest access lets anyone nearby read shared content.

Source-only changes include CYD navigation with no display driver or installable image. From liferaft-preview/cyd run a C11 host build of panel_test.c. Pass only prefiltered public snapshots into navigation.h. Change revision on content, credential or permission changes. Blank the old display before drawing a replacement when refresh signals a change. An unknown clock hides time-limited notices. The adapter must show a time warning. No hardware test is implied.

Command shows the time of each manual snapshot, limits incoming reading sizes and lets an administrator disconnect and remove the saved Home Assistant token. Revoke it at its source as well. Tests used synthetic responses on loopback. Existing backups can retain older settings.

## Included from preview 9

- The [planner](https://liferaft.page/demo/planner) and shared Full hub and Command panels can calculate solar yield from shade, weather and charging efficiency. Only the combined percentage goes into the plan. Do not count losses already included in sun hours. Hardware compatibility remains unverified.
- The household worksheet includes received stock, limits forecasts by expiry and flags missing dates before confirming readiness. Practice reports remain separate from actual events.
- [Android practice](https://liferaft.page/demo/android) follows the [0.3.0-alpha.5 host](https://github.com/LifeRaftProject/liferaft-public/releases/tag/android-v0.3.0-alpha.5) through startup, simulated permission failure and recovery, guest connection, offline reading and reconnection. The walkthrough uses sample content and simplified screens. It cannot start a hotspot, install an APK or request permissions.
- Side-by-side Mini guests can send a simulated check-in to the owner dashboard. Use fictional data only.

## Included from preview 8

New Mini setups in the [Quick Setup preview](https://liferaft.page/demo/?review=1#mini/setup) offer open guest access by default or a generated guest password. Full hub defaults to open on fresh setup and still requires the owner to confirm before broadcasting. Anyone nearby can read guest content while open. Existing saved choices and private owner access stay protected.

The website patch offers v2 for Mini 0.1.3 setup and v4 for deployment packages. To change an installed Mini, use Admin → Wi-Fi and power → Guest Wi-Fi, save and restart guest Wi-Fi. Forget the old guest network on the phone before reconnecting. No reset required.

Try Side by side from Mini or Full hub Admin on a wide screen. Publish an announcement to see the guest screen update. These are simulated actions.

Command administrators can save up to ten named manual estimates per account on Power, load a copy with confirmation and delete a saved copy. Nothing saves automatically. Copies include only validated forecast inputs. Other accounts cannot access them through these routes. Command backups include saved inputs, so protect backups and remember that restoring an older backup can bring back deleted copies. The database migration creates a pre-upgrade copy for existing stores. Test upgrades on a disposable copy and retain a separate backup before use. This source preview does not update installed servers or the public simulator.

[Offline tools and limits](https://github.com/LifeRaftProject/liferaft-public/blob/p0-preview.6/liferaft-preview/OFFLINE.md) · Command now identifies stale readings and cancels pending reads when settings change. Depot checks reserves and remembers catalog revisions. Source examples add bilingual guide lookup, matched power comparisons and CYD touch tests. No new firmware, executable or live integration is deployed.

Simulator pages now reference versioned scripts and styles to avoid mixing cached assets across website releases.

Try the [Command practice fleet](https://liferaft.page/demo/command) with fictional connectivity and action history. In Mini and Full hub, choose Practice scenarios for nine guided exercises and responsive widths. Full hub Announcements now previews public QR cards with a readable fallback. Use fictional information. Printed cards cannot be recalled.

Also included — an English manual household worksheet for Pi owner Supplies, Command Power and Full hub Admin → Readiness. Forecast water, meals, fuel and medication inventory with reserves. Review seven readiness areas and run seven isolated practice scenarios. Reports contain simulated gaps and tasks. The worksheet uses the browser date, keeps no permanent history and does not read or modify real inventory.

In [Full hub Admin](https://liferaft.page/demo/#hub/admin), try changing household size, meals and water, then open Pi supplies. Practice backing up and restoring the sample household or pairing a fictional Command server. Radio contacts start hidden. Share each independently and switch to Guest to check visibility. Delivery outcomes stay in the owner view. All these exercises reset on reload.

[Try the simulator](https://liferaft.page/demo/) · [Power planner](https://liferaft.page/demo/planner) · [Mini installation and releases](https://liferaft.page/releases/)

This is a **source and website preview**. It does not include a new signed firmware, Pi image, APK or Command installer. Existing hardware releases remain unchanged.

- Full hub adds an offline planner in guest Tools and owner Supplies. Command adds it on the Power screen alongside measured device status. Compare loads, solar and charging for 24 hours, three days or seven days. Plan codes let you transfer estimates manually. No automatic upload or browser storage.
- The browser simulator uses fictional households. Try guest and administrator views, checklists, a moderated board, library permissions, maps, sample media and the Pi template views. Some management screens and device responses are simulated. Use made-up data only.
- Mini starts on the released 0.1.3 interface. Choose the proposed changes link for the separate preview with guest layouts, local privacy controls and solar estimates. The [Mini setup and frontend patch](liferaft-preview/mini.patch) applies to the [named 0.1.3 source archive](https://github.com/LifeRaftProject/liferaft-public/releases/download/mini-0.1.3/LifeRaft-Mini-0.1.3-source.zip) from its source root. The historical Mini tree in this repository predates that archive. Do not flash a preview as 0.1.3.
- To try the included demo from a source archive, serve the liferaft-preview/public directory on loopback and open /demo/. The setup links lead to the public website. For example, from that directory run `python -m http.server 8765 --bind 127.0.0.1` and open [the local simulator](http://127.0.0.1:8765/demo/).

The calculator is a manual planning estimate. Check measured consumption, reserve assumptions and hardware ratings separately. It cannot establish electrical compatibility.

Verified with a disposable Command server, browser tests, rendered Pi templates, simulated Mini interfaces and numerical checks. A Pi Rust build, device field tests, signing and physical installation are still pending for these changes. Read [BUILDING.md](BUILDING.md) before building. Existing version numbers identify the upstream bases.
