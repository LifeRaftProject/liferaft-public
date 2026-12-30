# Load regional resources for offline guests

Start with one small item in the language and area your guests need. For example,
try a fictional town library guide before preparing a whole collection.

| What you have | Where to start |
| --- | --- |
| Configured Full Hub | [Prepare one area](#prepare-one-area-on-a-configured-full-hub) from a private plan through guest access. |
| Full Hub computer preview | Empty folders or fictional samples only. Keep real files out. |
| Classic Mini | Use the built-in guides. This profile has no card slot. |
| Mini with a supported card slot | Use built-in guides or a complete compatible package from the owner’s phone. |
| Command | Optionally estimate storage for files already in its library. |

**Today the process is manual.** Choosing a region or product does not fetch,
convert or publish resources. [Depot](../liferaft-depot/README.md) checks
approved packages and dependencies against its catalog. A plan can skip
optional items. It does not download or install files or fill the preview library.

For a configured Full Hub, [troubleshoot regional packs, map coverage and offline storage](REGIONAL_PACK_TROUBLESHOOTING.md).

## While you have internet

Choose one task before downloading. On a configured Full Hub, match
the publisher’s edition to the reader you have.

- **Read a local guide.** Start with a dated PDF from the authority
  covering your area. For an EPUB book, check the guest’s reading app.
- **Browse Wikipedia.** Choose a Kiwix ZIM archive by topic and date.
  Opening articles requires a working local Kiwix reader.
- **Explore streets.** Choose a compatible Protomaps PMTiles v3 extract.
  It needs separate preparation. A picture of a map cannot provide
  interactive street search.

- [ ] Choose the area, language and topic. Use the [regional source list](REGIONAL_RESOURCE_SOURCES.md)
  to find a publisher. Check the actual item's coverage, edition and date.
- [ ] Record its source link, license, required credit and next review date.
  Check [permission to share](LICENSING_AND_REDISTRIBUTION.md) with guests.
  Keep private information out. If permission is unclear, stop before sharing.
- [ ] Check the product section below **before downloading**. Compare file size
  with free space on both the preparation computer or phone and the target.
  Leave room for indexing, unpacking and a separate working copy.
- [ ] Save the permitted file and any required reader locally. Verify the
  publisher's checksum if supplied. Keep the original and credits together.
  A web bookmark alone will not work offline.

## Check a local book or map before loading it

For a **Kiwix book**, confirm the dated filename, exact byte count and
SHA-256 with the publisher. A [Depot preview](../liferaft-depot/preview-sources.js)
shows supplied metadata only. For a **regional map extract**, record the byte
count and SHA-256 of the original extract before copying it. The full
basemap has a different checksum. Follow the [map guide](OFFLINE_STREET_MAPS.md)
for permitted sources, region selection and attribution.

To check a copy in a separate working folder, run the matching command
from the repository root in Ubuntu with Node.js. Replace `BYTES`, `SHA256`
and the quoted path with the expected values and your local copy’s path.

```sh
node liferaft-depot/check-local-copy.js zim BYTES SHA256 < "book.zim"
node liferaft-depot/check-local-copy.js pmtiles BYTES SHA256 < "region.pmtiles"
```

Stop on any error. Without a trusted reference, leave the copy unverified.
A match checks the supplied size, digest and basic header only. Confirm
permission before loading, then [test the book or map offline as a guest](GUEST_OFFLINE_CHECK.md#check-shared-extras)
on the configured Hub.

## Prepare one area on a configured Full Hub

Use the private owner dashboard. These labels describe current source.
Older installations may differ. If a control is missing, check the installed
build with the maintainer. Keep real files out of the computer demo.

1. **Choose the area.** For local references, use **Settings** → **Where
   this hub is**. [Choose a country and locality](../liferaft-pi/README.md#prepare-regional-resources).
   Check the approximate match before **Confirm this area**.
   Before either Save button, review **Street maps to share with guests**.
   Saving applies checked maps. You can plan maps without changing this setting.
2. **For a map**, open **Settings** → **Manage map plans**. Pick a center
   on the local map or enter coordinates. Name the area, set **Radius** and
   **Units** (Miles by default), then **Preview area** → **Save private plan**.
   Repeat for each area. Saving reserves no space and starts no download.
3. **Choose the file and estimate space.** Check the [publisher, date, coverage
   and sharing rights](REGIONAL_RESOURCE_SOURCES.md). Compare the actual file
   size with [usable space](CONTENT_STORAGE.md#find-the-usable-space) on both
   devices. Allow extra room for indexes and a working copy. If the size is
   unknown, get an estimate before proceeding. **Linked content** counts
   identical files once at their last checks. It cannot tell you free space.
   For example, a 300 MiB map and a 200 MiB book need at least 500 MiB
   before indexes or extra copies.
4. **Prepare one copy manually.** For a street map, first choose **Prepare
   map** on the saved plan for the intended area, as described below.
   Obtain the permitted file while online.
   [Check the copy](#check-a-local-book-or-map-before-loading-it) before
   loading it. Stop on a mismatch.
   - **Book or document.** For an authorized PDF, EPUB or Kiwix ZIM, follow
     [Library → Your own files](WHERE_TO_LOAD_CONTENT.md#full-hub-where-owner-uploads-are-available).
     Check for **private** after upload. A ZIM needs a local Kiwix reader.
   - **Street map.** Before obtaining the file, choose **Prepare map** on the plan. If shown, give the
     **Preparation request** only to a trusted maintainer. It reveals your
     area and sends nothing by itself. The maintainer prepares a compatible
     [Protomaps PMTiles v3 extract and place index](OFFLINE_STREET_MAPS.md#check-a-configured-full-hub)
     separately. For a matching local file up to 512 MiB, enter the exact
     extract’s **Regional file SHA-256** and choose **Check and link privately**.
     Linking leaves existing guest permissions unchanged.
5. **Review and share.** Check the local copy offline first. With permission,
   open **Share** or **What Guests See**, select the intended items and review
   all checked editions. Choose **Save what guests see**, then **Preview guest page**.
   [Use guest Wi-Fi without internet](GUEST_OFFLINE_CHECK.md#check-shared-extras)
   to read a page or article, or pan and zoom near each map’s center and
   edges. Try a street search separately. A matching checksum cannot confirm
   coverage or current local conditions.

## Full Hub computer preview

**Keep real files out of the demo.** The steps below are for fictional
samples only. A fresh [preview from this source](../liferaft-pi/README.md#try-it-on-your-computer)
selects no optional library items for guests by default. Older downloads
may behave differently. Saved choices can persist. Review **What Guests See**.

Use the [Full Hub guide](../liferaft-pi/README.md#prepare-regional-resources).
These paths start in `liferaft-pi` and assume the default preview settings.
They describe a computer preview. Preparing a Pi card is a separate task.

| Item | Where it goes | What to check |
| --- | --- | --- |
| Document | Directly in `library/documents` | Match a [listed document](../liferaft-pi/content/library.toml) and supported language using `<id>-<language>.pdf` or `.html`. Keep base names unique. The [catalog](../liferaft-pi/crates/core/src/catalog.rs) skips unlisted files. PDF text extraction needs `pdftotext`. |
| [Kiwix book](OFFLINE_LEARNING.md) | Local `.zim` in `library/archives` | Prepare the matching Kiwix server archive in `library/tools` while connected. |
| [Street map](OFFLINE_STREET_MAPS.md) | `library/maps` | Choose PMTiles v3 with a gzip-compressed index and gzip-compressed vector tiles. Raw `.osm.pbf` cannot open here. |

- [ ] Follow [the refresh steps](../liferaft-pi/README.md#change-the-words)
  for document text or map place lists after adding or replacing files.
  Custom library settings can move documents and archives. Maps stay in
  `library/maps` in this preview.
- [ ] Start or restart the preview. At `http://localhost:8443`, open
  **What Guests See**, review all selections and choose **Save what guests see**.
- [ ] Open the running preview's guest page at `http://localhost:8090` on the
  same computer. Check a document search, book article or local street.

## Mini with a card slot

Check the [board profile](DEVICE_COMPATIBILITY.md) and [FAT32 package rules](CONTENT_FORMAT.md).
The XIAO ESP32-S3 Sense profile has emulator evidence only. Built-in guides
work without a card.

In the [current Windows Installer source](../liferaft-installer/README.md#mini-memory-cards),
**Mini memory card availability** is information only. The Installer does
not scan for cards, stage documents, write to a Mini card or export a
transferable Mini package. Keep your original files on the PC.

**Do not start a memory-card write with an older Installer**, even if it
offers a write button. If a write is already in progress, keep the card
connected until it finishes. Treat failed or uncertain results as unverified.
Do not retry or publish that copy.

- [ ] **Complete Mini package on a phone.** Save the compatible `.lrpack`
  before switching networks. In Files, check that the complete file is on
  the device, for example in **On My iPhone**, **On My iPad** or the local
  **Downloads** folder on Android. A cloud link or filename alone does
  not confirm a local copy.
  Join the Mini's owner Wi-Fi. On the owner page,
  open **Content** → **Add a package from this phone** → **Package file**.
  Check the size and available space, then choose **Send to the Mini**.
  Keep the page open and screen on. If a partial upload remains, select
  the same file and choose **Continue sending** when shown.
- [ ] Review the package in **Content**. Choose **Publish**
  only when available and sharing is authorized. Sending alone does not publish.
  If blocked, check the board, space, dependencies and package restrictions.
  A publisher-marked private package cannot be shared with guests.

## Optional Command storage estimate

- [ ] Open **Content library** → **Plan content**. Choose **Product**,
  **Collection** and **Kind**. Enter a whole-number **Storage budget (whole units)**
  and select MiB or GiB. For example, try 512 MiB for a fictional sample collection.
- [ ] Compare the public file count and bytes with your list. Missing files are
  excluded. Check incomplete collections, private files and overdue reviews.
  Leave private files private. Reduce the selection if over budget.
- [ ] Product choice changes guidance only. It does not filter incompatible
  files. The estimate neither saves nor transfers anything. Check actual free
  space separately.

## Check before relying on the copy

- [ ] Before an outage, ask a guest to join the guest Wi-Fi and use the
  guest page address shown by the device. If they see owner sign-in,
  ask them to check with the host. No owner access is needed.
- [ ] Without internet, stay on guest Wi-Fi. Open **Be prepared** on Mini
  if shown, or **All guides** on Full Hub. Check one shared item in
  each area. Read a page, follow an article link or try street search.
  Confirm the intended edition opens and private items stay hidden.
- [ ] Check the publisher, area, source date and expiry. A recent download
  can contain old information. Treat undated notices as unconfirmed
  and expired notices as out of date.
- [ ] If it fails, keep the working copy. Check the format, reader, location
  and guest visibility. Repeat the guest test after each correction.
