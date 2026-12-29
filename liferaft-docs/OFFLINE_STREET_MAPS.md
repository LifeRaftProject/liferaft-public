# Prepare a street map for offline use

Use the **Full Hub computer preview** to try one small region first. The
[README image](../README.md#explore-life-raft) illustrates the simulator.
A working street map needs a local archive. Choosing a country in setup
does not download one.

The Full Hub sends local vector tiles to [MapLibre GL JS](../liferaft-pi/web/static/map.js)
for panning and zooming. If the browser cannot draw them, the
[hub renders a picture](../liferaft-pi/crates/app/src/map.rs) with movement links.
The picture alone does not prove interactive rendering works.

- **Pi hardware target:** Raspberry Pi 4 with at least 2 GB RAM. The
  [hardware guide](../INSTALL.md#choose-your-hardware) suggests a 64 GB or
  larger card for a useful library. Check actual free space for the system,
  archive, search index and other files. Card capacity alone cannot predict fit.
- **Mini:** The Classic profile has no card slot. On a compatible card profile,
  a [Mini map package](CONTENT_FORMAT.md) uses PNG, JPEG, WebP or SVG images.
  It cannot substitute for the Full Hub street map.

## Choose a region while connected

1. Start at [Protomaps Basemap Downloads](https://docs.protomaps.com/basemaps/downloads).
   Choose a dated vector basemap build. Record the publisher, source URL,
   version, data date if available and required credits. Check permission for
   offline use and guest sharing. Terrain imagery is incompatible.
2. For a small area use the [PMTiles command-line tool](https://docs.protomaps.com/pmtiles/cli#extract).
   Replace the placeholders below with a permitted archive URL and the region's
   bounding coordinates in decimal degrees, west, south, east, north. Run in
   a separate working folder. Smaller areas reduce storage needs.
3. Never bulk-download or prefetch public OpenStreetMap tiles for offline use.
   Follow the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/).
   The Protomaps basemap is an ODbL Produced Work. Keep visible credit to
   OpenStreetMap contributors and the [OpenStreetMap copyright and license notice](https://www.openstreetmap.org/copyright/en).
   Check additional source terms before [redistributing files](LICENSING_AND_REDISTRIBUTION.md).

```sh
pmtiles extract "ARCHIVE_URL" region.pmtiles --bbox=WEST,SOUTH,EAST,NORTH
pmtiles verify region.pmtiles
pmtiles show region.pmtiles
pmtiles show region.pmtiles --metadata
```

**Stop if verification fails.** The CLI checks archive ordering and header
information. A publisher's full-build checksum applies to that exact build.
A regional extract has different bytes. Record a separate local checksum for
the extract with `sha256sum region.pmtiles` in Ubuntu and compare it after
copying. Neither check proves map coverage.

## Check compatibility before loading

- The [reader](../liferaft-pi/crates/core/src/tiles.rs) expects
  [PMTiles v3](https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md)
  with gzip internal compression and gzip-compressed MVT vector tiles.
  Raw `.osm.pbf`, raster tiles and renamed image files cannot be used.
- Minimum zoom must not exceed maximum zoom. Maximum zoom must be at most 24.
  For street search choose a maximum of **at least 12**. Below 12 the
  [index builder](../liferaft-pi/crates/app/src/workshop.rs) indexes towns only.
  Check for compatible layers such as `roads`, `places` and `pois`. A matching
  extension and zoom range do not guarantee street names or usable detail.
- The reader limits a packed tile to 8 MiB and a directory block to 16 MiB
  packed and unpacked. These are internal limits, not a whole-archive size rating.

## Load and test on the computer

**Use only files cleared for guest access.** On first start the
[preview launcher](../liferaft-pi/tools/preview.sh) can share the whole catalog.
Keep private material outside the preview library.

1. Follow [computer preview prerequisites](../liferaft-pi/README.md#try-it-on-your-computer).
   From `liferaft-pi`, create `library/maps` if needed. Put `region.pmtiles`
   directly there. This map folder stays the same with a custom library path.
2. In Ubuntu run `bash tools/dev/places.sh` after adding or replacing a map.
   Check for a successful count and a fresh `build/text/map-region.txt`.
   Start or restart the preview with `bash tools/preview.sh`.
3. On the same computer open the dashboard at `http://localhost:8443`.
   In **What Guests See**, review the map and other selections before choosing
   **Save what guests see**. During first setup, **Street maps to share with guests**
   lists available maps when present.
4. With internet disconnected and the preview running, open
   `http://localhost:8090/en/map` in a fresh guest browser tab. Pan across the
   region, zoom into two known streets and check labels, coverage and credits.
   Search for a known street and a town. Open a result and check its position.
   Distances are straight-line measurements. Do not assume route guidance.
5. If the map is blank, check the archive format, region, layers and sharing.
   If it draws but search fails, check the maximum zoom and rebuild the place
   list. Record fallback-only display separately. Repeat on the intended
   [guest network](GUEST_QUICK_START.md) before relying on a particular device.

For books and documents, use the [regional content checklist](REGIONAL_CONTENT_CHECKLIST.md).
