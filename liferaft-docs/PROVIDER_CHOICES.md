# Choose a source for your offline library

Start with one thing you want to open without internet access. On a configured
Full Hub, choose a file the reader can use. For a Mini, check the
[board and package limits](WHERE_TO_LOAD_CONTENT.md#mini) first.

## Check one edition before copying

Pick one area and an item you can test there. Check [regional sources](REGIONAL_RESOURCE_SOURCES.md)
for the publisher, actual coverage and source date. A catalog entry or area
selection alone does not download a file or send it to a device.

For a public-domain book, check that status where you will use and share
it, including the translation and artwork. **DRM-free** means the copy has
no digital lock. You still need permission to redistribute it. Keep the
license and required credits. If copying rights are unclear, stop.

Check [space on both devices](CONTENT_STORAGE.md). While online, save an
authorized edition from the publisher. Compare the byte count
and SHA-256 with trusted values for that edition. Stop on a mismatch.
Without a trusted checksum, mark the copy unverified. Even a match cannot
establish sharing rights or show that a reader can open the file.

## What do you want to open?

- **An encyclopedia article.** Choose a dated [Kiwix ZIM archive](OFFLINE_LEARNING.md#read-a-book-on-a-configured-full-hub).
  For WikiMed, look for the archive rather than an Android app. Check the
  edition date and included media rights. Use medical material for general
  reference only. It cannot replace qualified care. Test an internal link
  in **Books and Wikipedia** with the Hub’s Kiwix reader.
- **A lesson or exercise.** For a textbook, check the exact
  [OpenStax PDF and license](REGIONAL_RESOURCE_SOURCES.md#candidate-sources).
  If CC BY-NC-SA applies, check attribution, noncommercial use and
  share-alike requirements for adaptations. For Khan Academy exercises,
  [import a permitted channel in Kolibri](OFFLINE_LEARNING.md#practice-with-khan-academy-in-a-separate-player).
  A channel listing supplies no lessons. For a PhET simulation, check the
  individual license, offline permission and player separately. The Hub
  document picker provides no simulation runner.
- **A book.** [Search a local Project Gutenberg catalog](../liferaft-depot/BOOKS.md)
  by subject, genre or translation. The weekly CSV leaves file format,
  size and rights unknown. For Gutenberg or a Wikisource alternative,
  verify local copyright rules, the translation, illustrations and edition
  terms. If you have an authorized PDF or EPUB, [test the original pages](OFFLINE_LEARNING.md#add-a-lesson-learners-can-find).
  There is no Wikisource import step here.
- **A street map.** Ask the maintainer for a [compatible regional map](OFFLINE_STREET_MAPS.md#check-compatibility-before-loading).
  Protomaps or another compatible OpenStreetMap-based source must supply
  PMTiles v3 with gzip internal compression and gzip-compressed MVT tiles.
  Keep the required credits and check ODbL obligations. Raw OSM extracts
  need separate preparation. Never bulk-download public map tiles. Test
  street detail and place search separately.
- **Private notes.** Use the Full Hub’s **Incident Desk** notebook for
  household records. Its backup needs the notebook passphrase. The proposed
  Notes tab and optional owner-only FlatNotes or Joplin services are outside
  this workflow. Keep private notebooks out of the guest library.

## Prepare one item, then check it

1. Confirm [copying and sharing rights](LICENSING_AND_REDISTRIBUTION.md)
   separately. Keep the source, edition, credits, size and trusted checksum.
   Stop if private copying permission is unclear.
2. [Check space](CONTENT_STORAGE.md) before obtaining a permitted file. Keep
   the working copy through any replacement. [Update planning](../liferaft-depot/SUBSCRIPTIONS.md)
   does not schedule downloads or switch readers.
3. For a PDF, EPUB or ZIM, follow [Library → Your own files](WHERE_TO_LOAD_CONTENT.md#full-hub-where-owner-uploads-are-available).
   Enter a trusted publisher digest in **Expected SHA-256 (optional)** when available and
   confirm the file is private. Maps use separate preparation.
4. Only if authorized, review **What Guests See** and choose **Save what guests see**.
   Run a [fresh guest check offline](GUEST_OFFLINE_CHECK.md#start-on-local-wi-fi).
   If an item fails, withdraw it while you investigate. Previously saved
   copies remain on guest devices.

## Before switching editions

A newer listing may describe the same file. Check the
publisher’s edition and format. A listing alone won’t download or
activate a replacement.

1. **Keep the last verified copy.** Prepare the new file separately
   and privately. Pause if the transfer stops or if the size or checksum
   differs from the publisher’s values. Never replace
   the working copy with a partial file.
2. **Check which copy opens.** Open the new file offline in a compatible
   reader. Check the edition inside the file and try a changed page or
   illustration. If you still see the old edition or can’t tell which
   one opened, keep the new copy private.
3. **Confirm the switch.** Choose the tested edition for your own use.
   Decide separately whether to share it. If you have permission and
   choose to share, repeat the edition check as a guest.
