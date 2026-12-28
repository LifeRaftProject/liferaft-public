# Mini V3 · Preview 33

Apply Guest33.patch after [Preview 32](https://github.com/LifeRaftProject/liferaft-public/releases/tag/p0-preview.32). The development build now describes both guest recovery and no-name OK in English and Spanish while retaining 0.1.4 and 0.1.3 history.

## Checks

- Both 8 MB V3 lab units accepted 0.1.5-alpha.33 by development OTA and retained open guest access across reset.
- Chrome and Edge at 320 and 390 pixels passed open and password setup, Wi-Fi changes, bilingual guest navigation, large text, high contrast, dark mode, solar inputs and version history. Both types of guest QR decoded to exact synthetic network fields in all four layouts. Actual camera scanning is still open.
- The Edge recovery timer exceeded six seconds once under load and then passed three consecutive unchanged runs. Automatic Wi-Fi selection depends on the phone.
- Both browsers rejected a development package in the original offline installer. An isolated fixture accepted a matching ephemeral test signature and refused altered data, board, version, offset or signature. These checks do not establish real USB writing or production approval.

## Repeat

Use Preview 32's layout. With Node 22, Playwright and the browsers installed, run node mobile.cjs chrome 320 and python decode.py with Pillow and zxing-cpp. Repeat for 390 and msedge. Use synthetic data only. Run node test.cjs and node package-test.cjs with either browser argument. The latter needs the local development segments. The guest card comes from ../p031/site.

The unsigned alpha application SHA-256 is d9d9ea931185809e27a091da9bc2d7019e86db20e81a8631a75c12c8956d19ac. Independent review and a new hash are required for any production rebuild. No firmware or signing material included.
