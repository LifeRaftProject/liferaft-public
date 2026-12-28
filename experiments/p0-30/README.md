# Mini V3 hardware report · Preview 30

This is a test report for the [Preview 29 source](https://github.com/LifeRaftProject/liferaft-public/releases/tag/p0-preview.29). Both V3-profile 8 MB boards ran the same development-signed 0.1.4 build. This report contains no installable firmware. The production installer remains locked pending independent qualification and signing.

## If you cannot connect

1. Check the exact guest Wi-Fi name and password setting with the owner. The owner network is separate. Existing installations keep their saved choices.
2. If your phone remembers the old security setting, forget only that guest network and select it again. Choose to stay connected without internet. Enter a guest password only when the owner enabled one.
3. On the standard Mini network, open http://192.168.219.1/ in a browser. Bookmark it. The [printable card](https://liferaft.page/deploy/) works offline after download. Replace old cards after changing the guest password.

## Physical tests

- Confirmed both boards by hardware identity and flash size. Wrote all four image segments and verified them. Checked the installed app bytes independently after restart.
- Fresh setup offered open Wi-Fi. Both Android test clients joined protected Wi-Fi and loaded guest data. The Fire failed to join with an incorrect password. Both Minis retained protected settings after restart.
- The Samsung and Fire did not automatically rejoin when checked after restart. Selecting the saved SSID on Samsung worked without typing the password again. Fire was explicitly reconnected. After switching back to open access, removing stale profiles and rejoining worked on both devices.
- The Samsung and Fire each retrieved the exact candidate home page, release history, guest script and English and Spanish guide catalogs. Each read-only board rejected a post with HTTP 409. Each owner received a synthetic OK check-in. We swapped the Android devices and confirmed guest access to owner check-ins was denied. Temporary records were removed.
- On board B, a lab-only predecessor using the same source and a lower version marker updated to Preview 29 over owner Wi-Fi. Two further trial boots with a higher lab version marker were interrupted before confirmation. Both automatically returned to Preview 29. The saved guest password and owner login survived. Activation took 5.16 seconds in the timed run. The earlier five-second harness timed out. The actual admin client allows 30 seconds.

## Limits

Android HTTP checks used USB debugging while connected to each Mini over Wi-Fi. These checks do not measure uncoached touch usability, iOS, QR scanning or RF performance. The OTA predecessor models a version transition on the same board profile. It is not evidence that a classic 4 MB Mini can use V3 firmware. A reset during trial boot differs from removing power mid-write. Production signatures, independent review, real browser installation and interrupted-write recovery remain open.
