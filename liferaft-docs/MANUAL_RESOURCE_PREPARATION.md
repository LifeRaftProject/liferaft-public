# Prepare one offline book or street map

**Keep the computer demo separate.** Use empty folders or fictional samples only.
A fresh [preview from this source](../liferaft-pi/README.md#try-it-on-your-computer)
selects no optional library items for guests by default. Older previews
may have shared everything. Saved choices can persist. Review **What Guests See**.
Keep real files out of the demo, even if cleared for sharing.

1. Choose one item from the [resource directory](REGIONAL_RESOURCE_SOURCES.md)
   or [learning and reference guide](LEARNING_RESOURCE_CHECK.md). Record the
   publisher, edition, date, size and credits. Confirm permission for offline
   use and [guest sharing](LICENSING_AND_REDISTRIBUTION.md).
2. Check [storage on both devices](CONTENT_STORAGE.md), including space for
   any search index. While online, follow the [Kiwix book](#choose-a-book)
   or [street map for a separate Pi build](#choose-a-map-instead) steps for Full Hub.
3. Keep the file outside the shared library while you
   [check the local copy](#check-the-copy). Compare the byte count and
   SHA-256 with a trusted reference for that exact file.

**Using Mini instead?** A supported card model needs a compatible package.
The [local packaging tool](CONTENT_FORMAT.md#one-file-to-send-lrpack)
bundles an existing folder with a manifest and its listed files into
`.lrpack`. It cannot convert a loose file.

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

The commands print guidance only. Check the dates in the two math filenames.
For another list, change the input path in both commands. Replace `2`
with the bracketed number from your search on that unchanged list.
Searching this sample for `Reading` returns only **[3]**,
a Kolibri channel. Check the title and edition again before proceeding.

**Rights review required for every item** includes permission to share
the lesson and its media. **Expected SHA-256 (file unverified)** comes
from the supplied list. Depot has not checked the file. For a real book,
use the [Kiwix library](https://library.kiwix.org/) and confirm the exact
edition, byte count and SHA-256 with the publisher.
Use the SHA-256 shown beside **Downloads** for that exact dated edition
in the [Kiwix browse catalog](https://browse.library.kiwix.org/) as the
reference when checking the checksum you calculate from your copy.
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
  the checked book. Enter the trusted publisher checksum in **Expected
  SHA-256 (optional)** if available, then select **Add it**. Resume only
  with the original file and the same checksum, or leave it blank if
  originally blank. Check for **private**. In **What Guests See**, tick
  the book only if approved, review all selections and
  choose **Save what guests see**. In a fresh [guest session](GUEST_QUICK_START.md#which-address),
  open an article, follow an internal link and check the images you need.
- **Map on a configured Full Hub.** The dashboard file picker cannot load
  maps. Have the maintainer check the archive and place list in the
  separate Pi build. Follow the [configured Hub checks](OFFLINE_STREET_MAPS.md#check-a-configured-full-hub)
  to review guest visibility, pan and zoom between two known streets,
  test search and check coverage and visible credits.
