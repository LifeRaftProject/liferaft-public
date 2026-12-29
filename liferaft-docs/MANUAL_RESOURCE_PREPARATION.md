# Prepare one offline book or street map

Choose a **Kiwix book** for the Full Hub dashboard or a **regional PMTiles
extract** for the Full Hub computer preview. Work outside the library until
you have checked [permission to share](LICENSING_AND_REDISTRIBUTION.md).
Keep the source, edition, license and required credits with your records.
Allow space for the file on both devices and for any search index.

Run the commands from the repository root in Ubuntu. Replace example paths
with your own. The Depot commands use Node.js.

## Choose a book

Depot searches a normalized source list by title or
subject. This example uses [fictional records](../liferaft-depot/fixtures/source-picker.input.json).
Do not request the example URLs.

```sh
node liferaft-depot/preview-sources.js math < liferaft-depot/fixtures/source-picker.input.json
node liferaft-depot/preview-sources.js --prepare 2 < liferaft-depot/fixtures/source-picker.input.json
```

Two books have the same title. Check the date in the filename. Use the
bracketed number from the **same unchanged list**. The second command prints
instructions only. For a real book, replace the input path in both commands
or go directly to the [Kiwix library](https://library.kiwix.org/).
Confirm the exact edition, byte count and SHA-256 with the publisher.
Save the authorized `.zim` separately while connected. A Kolibri channel
requires [its own player](OFFLINE_LEARNING.md#practice-with-khan-academy-in-a-separate-player).

## Choose a map instead

Follow the [street map guide](OFFLINE_STREET_MAPS.md#choose-a-region-while-connected)
to select a permitted dated basemap and extract your area. Keep the bounds
and attribution. Never bulk-download public OpenStreetMap tiles.
Run `pmtiles verify` and check the [vector format and zoom levels](OFFLINE_STREET_MAPS.md#check-compatibility-before-loading).
Record the original **extract’s** size and SHA-256 before copying it.
The full basemap has different bytes.

## Check the copy

For either file, run these commands on the copy you intend to load.
Use the actual filename in both commands.

```sh
wc -c < "book.zim"
sha256sum "book.zim"
```

Compare the count and the first 64 hexadecimal characters of the checksum
output with your reference. **Stop on any mismatch.** Without a trusted
reference the copy remains unverified.

If your checkout includes `liferaft-depot/check-local-copy.js`, you can
also check the basic header. Replace `BYTES` and `SHA256` with the expected
values and run just the matching line.

```sh
node liferaft-depot/check-local-copy.js zim BYTES SHA256 < "book.zim"
node liferaft-depot/check-local-copy.js pmtiles BYTES SHA256 < "region.pmtiles"
```

A match tells you the copy agrees with the reference. It cannot establish
who supplied the original, grant sharing rights or prove offline usability.

## Load the file, then test without internet

- **Book on a running Full Hub.** Open **Library → Add your own files**
  (or **Your own files**). Check the room shown. Under **File**, choose
  the checked book and select **Add it**. Resume only with the identical
  file. In **What Guests See**, tick the book, review all selections and
  choose **Save what guests see**. In a fresh [guest session](GUEST_QUICK_START.md#which-address),
  open an article, follow an internal link and check the images you need.
- **Map in the computer preview.** The dashboard file picker cannot load
  maps. The preview can share the whole catalog on first start. Keep
  private files out. Follow [the loading steps](OFFLINE_STREET_MAPS.md#load-and-test-on-the-computer)
  to put the extract in `liferaft-pi/library/maps`, rebuild the place list
  and review sharing. In the offline guest view, pan and zoom between two
  known streets. Check search results, coverage and visible credits.
