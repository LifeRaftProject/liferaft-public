# How current is this Full Hub street map?

**Check each archive separately.** The date beside the OpenStreetMap credit
is the [earliest readable date](../liferaft-pi/crates/app/src/map.rs#L330-L333)
among maps loaded for that view. The Hub skips missing dates. Even when a
date appears, the area on screen could come from an undated archive.

## Keep one record per copy

Write **unknown** for missing dates. A map built today can contain older data.

| Record | Where to look |
| --- | --- |
| Source data date | Publisher’s snapshot date. The [Hub reader](../liferaft-pi/crates/core/src/tiles.rs#L188-L194) uses the OpenStreetMap replication timestamp `planetiler:osm:osmosisreplicationtime` when available. |
| Archive build date | Publisher’s build listing and version. Record any local extraction date separately. |
| Deployment date | When you put this exact copy on the Hub. Record the offline test date separately. |
| Copy and coverage | Publisher, source URL, credits, terms, filename, local SHA-256, intended area, bounds and maximum zoom. |

Use the [preparation guide](OFFLINE_STREET_MAPS.md) to check the copy and
rebuild its place list after replacement. Full Hub needs PMTiles v3 with
gzip-compressed directories and gzip-compressed MVT vector tiles. Mini’s
map images cannot run this test.

## Check the replacement offline

**Keep real archives out of the computer demo.** Use empty folders or
fictional samples only. A fresh [preview from this source](../liferaft-pi/README.md#try-it-on-your-computer)
selects no optional library items by default. Older choices can persist.
Review **What Guests See**.
Changing the library setting still leaves the demo reading `library/maps`.

1. On a configured Full Hub, review **What Guests See** before testing.
   Check that the intended map is approved for guests. If another map
   overlaps, it could supply the streets or search results. Unless you can
   test the replacement alone on a separate configured Hub, record the
   result as **unconfirmed for this archive**.
2. Before an outage, use [Guest Wi-Fi](GUEST_OFFLINE_CHECK.md) without
   internet. Open **Maps** → **Street map** on the guest page.
   Check the credits. Zoom in at a familiar intersection near the center
   and another near the intended edge. Compare street names and crossings
   with a dated local reference. Record gaps and picture-only display.
3. Under **Find a street, a place or a town**, try a town and each sample
   street separately. Choose **Search** and check where each result opens.
   Below maximum zoom 12 the [place list](../liferaft-pi/crates/app/src/workshop.rs#L128-L135)
   covers towns only. If search is missing or stale, ask the maintainer
   to check the place list and count for this exact archive in the separate
   Pi build. Repeat the guest check after any correction.
4. Record each sample separately, for example *center drawn and found,
   edge drawn but missing from search*. Leave untested areas marked **unchecked**.

These checks establish only what opened at the sampled points. They cannot
verify navigation, road access or current closures.
