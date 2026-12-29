# Life Raft Mini, web pages

Three separate pages: `guest` (guest network), `setup` (owner network, only while the Mini has no owner) and `admin` (owner network). Plain HTML, CSS and JavaScript. No packages to install, no outside files.

## Using the guest page

1. Join the Wi-Fi shown on the Mini's guest card. Stay connected if your phone says there is no internet. Open `http://liferaft/` in your usual browser. If it doesn't load, try the address printed on the guest card.
2. Choose a shortcut at the top of the page, search for a word such as `burns`, or browse **Topics**. The built-in guides work without internet or a memory card.
3. Before leaving the hotspot, choose **Keep a copy** → **Save on this phone**. Open the saved file (`life-raft-essentials.html`) from your phone's downloads to check that you can read it.

The saved file works without the Mini or JavaScript. It contains six guides in English and Spanish covering CPR, choking, bleeding, burns, safe water and power outages. **Open the essential guides** lets you read the same page without saving it. A bookmark saves the address only. Rejoin the Mini's Wi-Fi for the full guest page, current notices and any extra files.

**Which files are available?** The Classic Mini profile has no supported card slot. The XIAO ESP32-S3 Sense profile supports a card for compatible packages, so guests may also see maps or files the owner has published. That profile has been tested in an emulator only. See [Mini hardware profiles](../../liferaft-docs/DEVICE_COMPATIBILITY.md#life-raft-mini).

## Building and testing the pages

| Folder | What it is |
|---|---|
| `src/` | Production source |
| `demo/` | Invented data and the pretend Mini, for tests and the labeled demonstration. Never in a production build |
| `tools/surfaces.json` | Which files each page may contain. Nothing else gets in |

Commands, from the repository folder. Keep build output outside of folders that a cloud copies.

    node liferaft-mini/frontend/tools/build.js --out FOLDER            production
    node liferaft-mini/frontend/tools/build.js --out FOLDER --demo     demonstration
    node liferaft-mini/frontend/tests/test-texts.js                    texts and translations
    node liferaft-mini/frontend/tests/verify-build.js FOLDER           inspects a production build
    node liferaft-mini/frontend/tests/test-contract.js FOLDER          access rules over HTTP
    node liferaft-mini/frontend/tests/browser-tests.js --build FOLDER  all pages in Edge or Chrome
    node liferaft-mini/frontend/tests/test-demo.js DEMO_FOLDER         the demonstration
    node liferaft-mini/frontend/tools/test-device.js FOLDER            pretend Mini to try by hand

These tests use a pretend Mini on a computer. They say nothing about a real board or real phones.
