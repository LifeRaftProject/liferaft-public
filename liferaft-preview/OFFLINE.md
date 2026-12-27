# Offline source preview 6

These experiments use source files from the preview archive. The website remains on preview 5. No device update is required to inspect the examples.

## Command readings

The existing owner-selected Home Assistant integration still reads manually. Each result includes a check time, the source update time when known and a freshness label at the time of the request. At 15 minutes the update is flagged as old. A stable sensor may legitimately report the same state for longer. A timestamp in the future or without a time zone cannot establish recency. Missing or unavailable entities are identified separately. Re-read before making a decision. No notification or power action runs.

Saving settings aborts unfinished requests and drops late replies. Disable the integration to stop new reads. Clear the stored token and revoke it at its source when retiring access. The test fixture uses a substitute fetch function. No external credentials or live HA instance are needed.

Defer HA OS packaging until separate install, update, persistent storage, restore and removal tests pass. This preview does not publish sensors into HA or start any companion service.

## Find a guide

From the archive root run `node liferaft-intelligence/guide-index.js en power outage` or `node liferaft-intelligence/guide-index.js es apagón`. Search is limited to the two bundled public Mini guide documents. Each result identifies its section, original source references and revision. A 365-day review reminder is an editorial prompt. It does not certify an item as current. A missing match gives an empty list. The file pins detect changed inputs relative to this source tree. Verify the archive independently.

## Compare power modes

Run `node liferaft-preview/modes.js trial.json`. Supply a JSON object with a plan matching the forecast input in power.test.cjs. Give each load a unique name. Only loads with optional true, critical false and communications false are eligible to pause. Conservation pauses eligible loads marked defer true. Essentials pauses all eligible loads. Overnight removes eligible hours between 22:00 and 06:00. Output lists the affected loads, demand, reserve time and unmet demand. This calculation never sends actions.

An optional observed object can include normal, conservation, essentials and overnight entries. Each contains wh, start, hours and a shared trial identifier. Use the same load schedule, starting hour and duration for every reading. Null means measurement unavailable or unmatched. Negative savings mean the reading increased.

## CYD panel logic

The cyd folder contains portable C input logic for a proposed dual USB ESP32-2432S028R with ILI9342 and XPT2046. Compile panel_test.c with a C11 compiler and run it with assertions enabled. The test also supports freestanding wasm32 with the check export returning zero on success.

Start with native 320 × 240 landscape, RGB, rotation zero, no inversion. Supply the original raw channels to point exactly once. Before enabling a board profile, verify corners and center physically, including the controller axis convention. Check both SPI buses, flash size and chip revision. Measure internal free memory while guests connect. Render only guest-approved fields. A change to access or page must invalidate active gestures and clear restricted pixels before the next draw.

This is an input component only. Display drivers, ESP-IDF build, recovery and installation remain unqualified. Never use a generic Mini image for a panel qualification test.
