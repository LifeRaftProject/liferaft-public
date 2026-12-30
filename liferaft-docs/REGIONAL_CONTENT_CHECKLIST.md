# Load regional resources for offline guests

Start with one small item in the language and area your guests need. For example,
try a fictional town library guide before preparing a whole collection.

| What you have | Where to start |
| --- | --- |
| Configured Full Hub | Use **Library** → **Add your own files** or **Your own files** for supported documents and books. Maps need separate Pi preparation. |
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
  before switching networks. Join the Mini's owner Wi-Fi. On the owner page,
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

- [ ] Before an outage, write down the guest Wi-Fi name, guest page address
  and one guide title. Keep owner details off the note. Once connected,
  ask a guest to find and read that guide offline without help. Check
  **Be prepared** on Mini if shown, or **All guides** on Full Hub. Use the
  [offline guest checklist](GUEST_OFFLINE_CHECK.md) to test shared extras.
- [ ] With internet unavailable, keep the local connection needed for your
  product. On a Mini or Pi, switch from owner Wi-Fi to the
  [guest network and address](GUEST_QUICK_START.md#which-address). In a fresh browser session,
  open the actual file, article or street map. Check language, date, readable
  text or map coverage, credits and absence of private material.
- [ ] If it fails, keep the working copy. Check the format, reader, location
  and guest visibility. Repeat the guest test after each correction.
