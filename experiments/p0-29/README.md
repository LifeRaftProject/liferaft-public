# Life Raft · P0 preview 29

[Guest card](https://liferaft.page/deploy/) · [Full hub simulator](https://liferaft.page/demo/#hub/admin) · [Power planner](https://liferaft.page/demo/planner.html)

Source and offline tools only. No flashable firmware or signing keys. The released Mini installer stays on its existing version. This preview leaves saved Wi-Fi settings alone.

## Guests

Download mini-guest-card.html and open the saved copy on a private computer. Enter the guest network shown in Admin. Open is selected by default on the card. For a protected network select the password option and supply the guest password. The printed QR contains it. Clear the card after printing. Forget only the affected guest network if your phone remembered an older setting. The printed instructions assume the standard Mini address.

## Source

Start from the [Lab 27 source instructions](https://github.com/LifeRaftProject/liferaft-public/tree/preview/mini-mesh-27/experiments/mini-mesh). Apply its Mini-Cross-Mesh.patch to the named 0.1.3 source ZIP first. In that extracted root, use the following commands with original line endings.

```sh
git -c core.autocrlf=false apply --check Mini-Guest-29.patch
git -c core.autocrlf=false apply Mini-Guest-29.patch
node liferaft-mini/frontend/tools/build.js --out front
node liferaft-mini/frontend/tests/test-texts.js
```

The 17-file change combines open or protected quick setup, guest layout choices, offline help, bilingual release history and daily solar estimates. The optional V3 markers follow Lab 27. Site29.patch applies separately to the Site28 website. Mini browser tests use tests.cjs beside source/, front/ and site/ with Playwright and Chrome installed. The test device runs on loopback.

## Verification boundaries

- Both installed Mini 0.1.4 lab boards passed Android guest access, portal reopening and owner-route denial using the Samsung and Fire. The new candidate ran in a Chrome test device. Physical switching and upgrade checks remain open.
- Chrome passed quick setup in both modes, owner mode changes through page reloads, bilingual help, a guide shortcut, high contrast, dark and large text, a 12-load solar limit and fractional panel rejection. Classic and V3 compiled with development signatures. Neither was installed.
- The Full hub and Command demos keep up to ten temporary plans. Reload clears them. Export a plan code for later use. Role separation, language switching, missing map and radio fallback and recovery were tested. These are fictional data and browser estimates. Physical Pi, Command persistence and metered comparisons are separate work.
- check-v3.py is an offline review aid. Supply a trusted review record, never one from the package under test. It must contain SHA-256 values for bootloader.bin, partition-table.bin, ota_data_initial.bin and unsigned-app.bin, plus key_sha256 for the RSA public PEM, verifier_sha256 for the trusted espsecure executable and content_key for the uncompressed public point in hex. It verifies an already signed app and writes a new unsigned manifest draft. The development snapshot only tested the workflow. Production review, signing, USB installation and OTA qualification are pending.
