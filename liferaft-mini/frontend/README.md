# Life Raft Mini, web pages

Three separate pages: `guest` (guest network), `setup` (owner network, only while the Mini has no owner) and `admin` (owner network). Plain HTML, CSS and JavaScript. No packages to install, no outside files.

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
