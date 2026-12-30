# Prepare a street map for offline use

Start with one small region for a **configured Full Hub**. The
[README image](../README.md#explore-life-raft) illustrates the simulator.
A working street map needs a local archive. Choosing a country in setup
does not download one.

**Before an outage**, choose a dated build below and check the license for
offline use and guest sharing. While online, save a permitted regional
extract and [check the local copy](MANUAL_RESOURCE_PREPARATION.md#check-the-copy).
Then [check the prepared map on a configured Hub](#check-a-configured-full-hub).
These steps are manual. For a reference archive instead, follow the
[Kiwix book guide](MANUAL_RESOURCE_PREPARATION.md#choose-a-book).

The Full Hub sends local vector tiles to [MapLibre GL JS](../liferaft-pi/web/static/map.js)
for panning and zooming. If the browser cannot draw them, the
[hub renders a picture](../liferaft-pi/crates/app/src/map.rs) with movement links.
The picture alone does not prove interactive rendering works.

- **Pi hardware target:** Raspberry Pi 4 with at least 2 GB RAM. The
  [hardware guide](../INSTALL.md#choose-your-hardware) suggests a 64 GB or
  larger card for a useful library. Check actual free space for the system,
  archive, search index and other files. Card capacity alone cannot predict fit.
- **Mini:** Classic has built-in guides and no card slot. On a compatible card profile,
  a [Mini map package](CONTENT_FORMAT.md) uses PNG, JPEG, WebP or SVG images.
  It cannot substitute for the Full Hub street map.

## Choose a region while connected

1. Start at [Protomaps Basemap Downloads](https://docs.protomaps.com/basemaps/downloads).
   Choose a dated vector basemap build. Record the publisher, source URL,
   version, data date if available and required credits. Check permission for
   offline use and guest sharing. Terrain imagery is incompatible.
2. For a small area use the [PMTiles command-line tool](https://docs.protomaps.com/pmtiles/cli#extract).
   For `ARCHIVE_URL`, use the direct URL of the permitted vector `.pmtiles`
   build, not the downloads page. `pmtiles extract` copies existing tiles
   for your area. It cannot turn [Geofabrik raw OSM data or Natural Earth
   maps](REGIONAL_RESOURCE_SOURCES.md#candidate-sources) into street tiles.
   Building compatible vector layers from raw data requires separate tools.
   If you already have a compatible regional PMTiles file, skip extraction
   and replace `region.pmtiles` in the checks below with its filename.
   For extraction, enter the bounding box in decimal degrees, **west, south,
   east, north**. Use a separate working folder. A smaller area saves space.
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

**Keep the computer demo separate.** Use empty folders or fictional samples only.
A fresh [preview from this source](../liferaft-pi/README.md#try-it-on-your-computer)
selects no optional library items for guests by default. Older previews
may have shared everything. Saved choices can persist. Review **What Guests See**.
Keep real files out of the demo, even if cleared for sharing.

For a fictional test map only, the [demo](../liferaft-pi/README.md#try-it-on-your-computer)
uses `library/maps` even with a custom library path. Never put the regional
extract from the steps above there.

## Check a configured Full Hub

1. The dashboard file picker cannot add maps. A real map and its place
   list need [separate preparation](../liferaft-pi/tools/dev/places.sh)
   for the [Pi image](../liferaft-pi/tools/dev/image/final.sh) in a build
   workspace kept separate from the demo. If the map is missing, stop
   and ask the Hub maintainer to check the build.
2. Before guest access, review **Street maps to share with guests** if
   shown during setup. Saving setup shares checked maps. A fresh Hub
   can start with maps selected. In
   **What Guests See**, check every selection and choose **Save what guests see**.
3. Before an outage, use the [guest network](GUEST_QUICK_START.md#which-address)
   without internet. Open `/en/map` on the Hub in a fresh browser session.
   Pan across the region, zoom into two known streets and check labels,
   coverage and credits. Search for a known street and a town. Open a
   result and check its position. Distances are straight-line measurements.
   Do not assume route guidance.
4. Record picture-only display separately. Repeat the [offline checks](MAP_FRESHNESS.md#check-the-replacement-offline)
   on the intended guest network before relying on a particular device.

## If the map draws but search fails

Check the [setup message](../liferaft-pi/crates/app/src/owner/setup.rs) for
that map. **Place index detected. Test a local name.** means the Hub found
readable entries. The [index check](../liferaft-pi/crates/core/src/places.rs)
can sample just the ends of a large list. Test a familiar street and town
to check the area you need.

- **Place index missing**, **Cannot read the place index** or **Place index
  is older than the map**. Ask the maintainer to rebuild the list in the
  separate Pi build workspace. Never run the demo there. Check the output
  of `bash tools/dev/places.sh` from this run. For `library/maps/region.pmtiles`,
  look for a count ending in `streets and places in build/text/map-region.txt`.
  An older file can remain after a failed run. Check the folder, lowercase
  `.pmtiles` extension and that the map is a regular file.
- **No places indexed** or **only towns found**. Check the layers, maximum
  zoom and named roads. A positive count can include towns alone. Zooming
  in on the screen cannot add detail missing from the archive.
- **Search works only on the dashboard.** Once the configured Hub has the
  matching list, review all selections under **What Guests See** and choose
  **Save what guests see** only if authorized. Retest in a fresh guest
  session. With several maps, the search box can appear even if only one
  map has a place list.

If the map itself is blank, first check the archive format, region, layers
and guest sharing. A place list alone cannot supply missing map tiles.

For books and documents, use the [regional content checklist](REGIONAL_CONTENT_CHECKLIST.md).
