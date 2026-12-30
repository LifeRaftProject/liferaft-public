# Content format

The exact rules are the JSON schemas in `liferaft-shared/schemas`. If this text and a schema disagree, the schema wins.

## Choose content during Mini setup

- **Guides only.** Finish setup without a card. The Classic profile has no supported card slot. Check the [Mini hardware profiles](DEVICE_COMPATIBILITY.md#life-raft-mini) before buying storage.
- **Small local collections.** On a supported Mini with a readable card, open **Content** on owner Wi-Fi after setup. Check free space and choose a trusted Mini `.lrpack`. Review the package and rights after file checks. Unapproved packs stay private. Previously approved, unchanged copies can return automatically after verification.
- **Reading and media.** A package can offer PDF or TXT documents and EPUB, MP3 or MP4 downloads. Test a copy offline in a compatible reader or player. A Mini map is a packaged image. See the [Mini reading guide](../liferaft-mini/frontend/README.md#reading-books-from-a-mini-memory-card).
- **Larger collections.** Compare the [Full Hub source preview](../liferaft-pi/README.md#prepare-regional-resources) for street maps and compatible Wikipedia or WikiMed ZIM archives with a local Kiwix server. Check [resource requirements](REGIONAL_RESOURCE_SOURCES.md) separately. Kolibri courses need a compatible learning service. Mini setup does not install these services or fetch collections.

## On the memory card

```text
/liferaft/packages/<package-id>/
    manifest.json        what the device checks
    manifest.sig         the publisher's signature (optional)
    index.json           what the reader sees
    ...                  the files
```

- The card needs the FAT32 file system. The Mini reads it and never formats it.
- Package IDs use `a-z`, `0-9` and `-`, up to 40 characters.
- File names use letters, digits, `-`, `_` and `.`, up to 96 characters with folders. No name starts or ends with a dot. The card ignores the difference between big and small letters, so two names that differ only in that are one file, and no listed file may be called `manifest.json` or `manifest.sig`.
- `.incoming` and `.trash-<package-id>` are the Mini's own folders, for uploads and deletions in progress.
- Everything else on the card is ignored.

## manifest.json (`content-manifest.json`)

Holds the ID, version, title, publisher, creation date, public or private class, supported products and versions, other packages it needs, and one entry for each file with path, size and SHA-256.

A package that its publisher marks as private can't be published on the guest hotspot.

## index.json (`content-index.json`)

One entry for each item, with ID, version, section, kind, title, summary, language, source with date, license, verification date, optional expiry date, file, size and SHA-256.

| Kind | File | Shown as |
|---|---|---|
| guide | Guide document in JSON | Native page, same look as the built-in guides |
| article | HTML | Separate page without scripts |
| map | PNG, JPEG, WebP or SVG | Map viewer with source and date |
| document | PDF or text | Opens or downloads |
| download | Any allowed type | Downloads |

## Guide documents (`guide-document.json`)

Guides are data, not HTML: headings, numbered steps, warnings and paragraphs, with the sources. The page puts them on screen as plain text, so a guide can't bring in code. The built-in guides use the same format.

## Rules for health and safety text

1. Each guide names its sources, with the date they were read.
2. Only authoritative sources: CDC, FDA, FEMA, the National Weather Service, Ready.gov, NIH, Poison Control and similar.
3. The guide's own words, short and in the order of action. No invented step or number.
4. Spanish says the same as English. A test compares the structure and the numbers.
5. A guide without a source doesn't build.

## Signatures

`manifest.sig` holds an ECDSA P-256 signature over the exact bytes of `manifest.json`. The manifest covers every file through its SHA-256, so the signature covers the whole package.

| Mini **Content** status | What it tells you |
|---|---|
| **signature is valid** | The manifest matches the publisher key in the firmware. |
| **not signed** | There is no signature to confirm the publisher. Check the source independently. |
| **signature doesn't match** | The Mini could not verify the signature. The publisher key may be missing. Publication is blocked. |

- [ ] **Source.** Confirm where this version came from. Matching file hashes
  show that the files agree with the manifest. An unsigned manifest alone
  cannot establish who supplied them.
- [ ] **Permission.** Check [redistribution terms](LICENSING_AND_REDISTRIBUTION.md)
  for every item and review the whole package for private material. Keep it
  private if permission or provenance is unclear.
- [ ] **Guest access.** Choose **Publish** only if you intend to share this
  version. Wait for **Checking the files** to finish and look for **Published**.
  Use **Take back** to stop sharing from the Mini. Copies guests already
  saved remain on their devices.

## One file to send (`.lrpack`)

The owner's phone can send a whole package to the Mini as one file.

| Bytes | Content |
|---|---|
| 0 to 7 | `LRPACK01` |
| 8 to 11 | Size of `manifest.json`, lowest byte first, at most 96 KiB |
| 12 to 15 | Size of `manifest.sig`, lowest byte first, at most 80; 0 when not signed |
| then | `manifest.json`, then `manifest.sig` |
| then | Every file, in the order the manifest lists them |

The manifest says each file's size and SHA-256, so the file needs no other index. It isn't compressed. To make one from a package folder:

```sh
node liferaft-shared/tools/make-lrpack.js FOLDER [OUT-FILE]
```

The tool checks every file against the manifest, includes `manifest.sig` when the folder has one, never signs anything and never overwrites a file.

## Changes to the format

The `schema` field holds a name and a main version, such as `liferaft.content-manifest/1`. New optional fields don't change the number, and readers ignore fields that they don't know. A change that breaks readers gets a new number. A device refuses a main version it doesn't know, and says so.
