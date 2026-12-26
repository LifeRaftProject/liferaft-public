# Third-party notices

What the source in this repository contains or uses that others made. Each part keeps its own license and copyright.

## In the source

| Part | Where | License |
| --- | --- | --- |
| MapLibre GL JS 6.23.1, without the source map comment | `liferaft-pi/web/static/map/maplibre-gl*` | BSD 3-Clause, see `liferaft-pi/web/licenses/maplibre-gl.txt` |
| Protomaps basemap styles, and map symbols made from tangrams/icons | `liferaft-pi/web/static/map/` | BSD 3-Clause for the style code, CC0 for the design, MIT for the symbols, see `liferaft-pi/web/licenses/protomaps-basemaps.txt` |
| hash-wasm 4.12.0 (its Argon2 build) | `liferaft-pi/web/static/hash-wasm.js` | MIT, see `liferaft-pi/web/licenses/hash-wasm.txt` |
| kdbxweb 2.1.1, with fflate 0.7 built into it | `liferaft-pi/web/static/kdbxweb.js` | MIT, both, see `liferaft-pi/web/licenses/kdbxweb.txt` |
| Text of the GNU General Public License 3, for software the hub can hand out | `liferaft-pi/web/licenses/gpl-3.0.txt` | |
| OpenStreetMap attribution text for the maps | `liferaft-pi/web/licenses/openstreetmap.txt` | Map data is ODbL 1.0 |

The hub talks to Meshtastic and MeshCore radios with its own code, which follows the message numbers those projects publish. No code of theirs is included.

## Used to build, not included here

- **Rust libraries of the hub**, listed with their versions and checksums in `liferaft-pi/Cargo.lock`. All are under permissive licenses (mostly MIT or Apache 2.0, also BSD, ISC, Zlib and Unicode-3.0), except `serialport` under the Mozilla Public License 2.0.
- **Espressif ESP-IDF 5.5.7** and what it brings (FreeRTOS, lwIP, Mbed TLS and others) for the Mini, under Apache 2.0, MIT, BSD and other licenses.
- **Espressif esptool**, GPL 2.0 or later, which the Installer package carries as a separate program.
- **Node.js**, MIT and others, which the Installer package carries and Command runs on.

## What a finished device carries

A memory card or a firmware image holds more than this source: an operating system, the Kiwix reader (GPL), radio firmware, phone apps, maps, books and documents. Whoever passes one on has to follow each license and offer the source where a license asks for it. See [redistribution of content](liferaft-docs/LICENSING_AND_REDISTRIBUTION.md).
