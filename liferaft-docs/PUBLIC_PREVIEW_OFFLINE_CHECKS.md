# Can a visitor reopen Life Raft offline?

Use this checklist on a corrected public preview before advertising offline access.
The decisive test is opening an essential guide from a closed app with no network.
Record installed app, browser tab, downloaded HTML and local simulator separately.

## Prepare the run

- [ ] Record the public build ID, entry link, expected app scope, start URL and
  exact list of included resources. Mark unknowns as blocked.
- [ ] Use a fresh disposable profile and fictional content only. Use a local
  mirror with the same path structure and an isolated test origin. Keep the
  original build unchanged. Block outbound traffic.
- [ ] Repeat in desktop Chromium with keyboard, Android Chrome emulator and
  iOS Safari simulator where available. Record OS, browser version, display
  mode and language. A resized desktop window counts only as layout evidence.
- [ ] Pick one bundled guide and one optional resource. Record their titles and
  a line from each so a placeholder or stale result cannot pass.

## First visit

- [ ] Follow the advertised preview link on the mirrored project entry page.
  A visitor can identify the preview, choose guest reading without an account
  and return to the product list. Setup and device actions remain separate.
- [ ] Ask a tester to “Save a guide for when you lose internet.” Record first
  click, wrong turns and any help needed. They can tell what is saved, where
  to reopen it and what still needs a connection.
- [ ] At 320 and 390 CSS pixels and desktop 200% zoom, check long titles,
  navigation and status text for clipping. Test English and Spanish where
  offered. Tab through controls, activate by keyboard and return from dialogs.
  Check visible focus, labeled controls and spoken progress and error messages.
- [ ] Cancel installation. Reading still works and the prompt stays dismissed.
  With installation unavailable, instructions offer a working alternative
  or explain the limitation. No false success or repeated prompt.

## Install and reopen

1. Start clean and online at the test origin. Check the manifest name, icon,
   start URL and scope. Confirm unrelated routes stay outside worker control.
2. Use the visible install action or browser menu. On iOS test Add to Home
   Screen. Launch from the icon and record actual display mode and URL.
   Record a shortcut separately. Complete offline preparation in that context.
3. Wait for explicit readiness. Record the controlling worker version and
   saved items. Leave the bundled guide unopened. Close every tab and app
   window. Preserve the profile and storage.
4. Stop the local server and disable network access in the test environment.
   Verify an uncached control page fails. Launch from the icon twice, closing
   the app between runs. Check the guide text, language switch, search, Back
   and Home. No essential step may depend on a successful network request.
5. Repeat with the saved deep link in the browser. Record this separately.
   An unsaved optional item should explain its availability and offer a way
   back to saved content. Restore connectivity and verify retry works.

## Failure drills

| Change in a disposable profile | Required result |
| --- | --- |
| First visit offline, before any save | Record browser failure or available fallback. Never promise first-use access without preparation. |
| Interrupt a required asset mid-save | No ready signal. Reconnect and retry without duplicates, then repeat the cold launch. |
| Deny storage or exhaust test quota | Clear failure and recovery instructions. Previously saved guides stay readable when still present. |
| Evict cached content after success | Check for stale readiness. Record any browser-level failure. Reconnect and verify repair before claiming readiness again. |
| Interrupt update from A to B | A remains usable offline. Complete B online, close all windows and verify B offline with no mixed versions or lost saved selections. |
| Open another product or setup route | No preview shell replaces that page. Back returns to the expected screen. |

## Public fallback control

For [Preview 20](https://github.com/LifeRaftProject/liferaft-public/tree/72589410be2ea1b2b90e98bef0800dcf62d5d615/liferaft-preview),
compare the ZIP and HTML checksums with PREVIEW.md. Extract the ZIP, run
`node start.cjs` and open the printed address. Choose **Field kit**, verify
the filename and follow **Back to products**. Stop the server. Open
`Life-Raft-Field-Kit.html` directly while offline, expand **Offline guides**
and change language. Report each step independently. Neither path proves
installed app behavior.

## Decision record

Use one row per case and platform. Keep evidence local and fictional.

| Build and entry | Platform and mode | Case and network | Expected | Observed | Pass, fail or blocked | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

Hold the affected offline claim for any false readiness, missing essential
content, inaccessible critical control, lost data or unverified cold launch.
Record the exact failing step and repeat it plus both cold launches after a fix.
