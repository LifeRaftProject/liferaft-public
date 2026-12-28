# Mini V3 review candidate · Preview 35

This is a development prerelease. The only end-user file here is the optional printable [guest Wi-Fi card](mini-guest-card.html). Open it offline, enter guest details only and keep password cards private. Do not flash these patches or use them to bypass an occupied-board warning.

## What worked on hardware

The public installer at https://liferaft-aop.pages.dev/flash/v3/ opened the real Web Serial chooser in desktop Chrome on Mini A and Edge on Mini B. Both boards were configured. Both checks found existing data and stopped without writing. Neither browser completed a blank-board installation. No production firmware is provided.

With 0.1.5-alpha.34 still on both boards, Samsung and Fire reached their respective open guest networks. After restarting the Minis, Fire reached its portal in 3.7 seconds. Samsung left its network, chose another by 7.9 seconds and needed manual selection after the 55-second observation window. Selecting the original Mini restored access. Both devices received the expected home, history, guest script and English and Spanish guide bytes. The card now explains how to return without accidentally sending a message twice. An offline web page cannot force a phone to change Wi-Fi.

## Candidate checks

The unsigned 0.1.5 V3 application SHA-256 is c1a7909bbf2cf3a74927a334fb12c97ee32c42610903579b2735048663780245. Independent review is pending. Disposable RSA-3072 and Ed25519 signing rehearsals passed. The production verification path rejected the development signature. The ZIP assembler refused changed segments, extra files, missing or invalid signatures, a wrong board, version, capacity or file order.

Installed Chrome and Edge passed local hosted and offline installer fixtures. A test-only trust root enabled the positive fixture. The original trust root refused it. Both browsers rejected altered data, board, version, offset and signature variants. Guest tests covered recovery without resubmission, network change bursts, print visibility, Wi-Fi card and bilingual small-screen behavior.

## Reproduction

Apply Guest35.patch to the integrated Preview 34 source. Apply Card35.patch and Site35.patch to separate paths in the Preview 31 site. The card is independent. Hold Site35.patch for coordinated qualification of both installer versions and setup helpers. The live installer still targets 0.1.4.

Place the source and website under source and site, build the Mini frontend to front and put the lab fixture segments, test-public.pem and development.json in review. With Playwright and desktop browsers installed, run each of test.cjs, mobile.cjs, web.cjs and package-test.cjs with node, passing chrome or msedge. Run python test_assembly.py review PATH_TO_ESPSECURE with cryptography installed. See [release checks](RELEASE.md) for physical testing still required.
