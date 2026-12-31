# Offline field kit

Use the field kit on a computer or phone, without a Hub. It combines the current Mini guides with the worksheets and practice activities recovered from the preview series through `preview/library-21`.

## Build and open

From the repository root, with Node.js 22 or newer, run

```
node liferaft-field-kit/build.cjs Life-Raft-Field-Kit.html
```

Choose a new output filename each time. This command uses the local Mini guide sources, illustrations, shared QR code, Hub power calculator and license notices. It needs no package installation or internet connection. Copy the **single HTML file** to your device and open it in a browser with JavaScript enabled. A file previewer that blocks scripts will not run the tools.

- In **Offline guides**, search either language. Select **Show both languages** to compare a checklist side by side. Speech requires a matching local voice.
- In **Power**, replace example loads and charging assumptions with your own measurements. Keep reserve capacity and check startup limits against your equipment. The Full Hub also has a smaller bilingual planner under **Tools**.
- Under **Supplies**, enter remaining quantities and dates. **Save or open a household plan** exports only the listed inputs to a plain JSON file. Store it privately. Opening a saved plan requires review and confirmation. A Hub power code and the household file use different formats.
- The panel, simulated notices, reception exercises and guest views are for practice. The kit does not read devices, send reports or receive alerts. Field checks are manual. Expired and missing information require a new check.

Closing or reloading clears the working session. Keep other emergency resources available. Check the date and local applicability of each guide.

## Check

```
node --test liferaft-field-kit/*.test.*
```

For optional simulated DOM checks, run `node liferaft-field-kit/check-ui.cjs` with jsdom 26 available on the Node module path. These exercise the assembled scripts and the Hub calculator with synthetic inputs. Canvas drawing is stubbed. Browser layout, real speech, file handling on each platform and physical hardware require separate checks.
