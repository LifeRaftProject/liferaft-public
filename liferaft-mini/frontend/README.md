# Life Raft Mini, web pages

Three separate pages: `guest` (guest network), `setup` (owner network, only while the Mini has no owner) and `admin` (owner network). Plain HTML, CSS and JavaScript. No packages to install, no outside files.

## Using the guest page

1. Join the Wi-Fi shown on the Mini's guest card. Stay connected if your phone says there is no internet. Open `http://liferaft/` in your usual browser. If it doesn't load, try the address printed on the guest card.
2. Choose a shortcut at the top of the page, search for a word such as `burns`, or browse **Topics**. The built-in guides work without internet or a memory card.
3. Before leaving the hotspot, choose **Keep a copy** → **Save on this phone**. Open the saved file (`life-raft-essentials.html`) from your phone's downloads to check that you can read it.

The saved file works without the Mini or JavaScript. It contains six guides in English and Spanish covering CPR, choking, bleeding, burns, safe water and power outages. **Open the essential guides** lets you read the same page without saving it. A bookmark saves the address only. Rejoin the Mini's Wi-Fi for the full guest page, current notices and any extra files.

**Which files are available?** The Classic Mini profile has no supported card slot. The XIAO ESP32-S3 Sense profile supports a card for compatible packages, so guests may also see maps or files the owner has published. That profile has been tested in an emulator only. See [Mini hardware profiles](../../liferaft-docs/DEVICE_COMPATIBILITY.md#life-raft-mini).

## Reading books from a Mini memory card

**Guests.** Search the guest page for a title, collection name or file format. For example, try `juniper epub` for a fictional collection called *Juniper Books*. Search uses local listings and the file selected for your language. It can return partial matches, so check the format and collection shown under the title. The Mini does not search the internet or the text inside books.

When reading files are listed, open **Filter reading files** on the results page. Select a format, a collection or both. Filtered results must match your selections and require every indexed search term. A term can still match part of a word. Typing `pdf` alone is still an ordinary keyword search. Choose **Clear filters** to include guides and other results again. A new search starts without filters.

Open a result to check its source, license and size. **Keep a copy** also lists published downloads. Choose **Save on this phone** for a downloadable file. Open an EPUB from Downloads in a compatible reader. A PDF or plain text document may open in your browser or be saved, depending on your phone. Before leaving the hotspot, check that the saved book opens offline. Saving the essential guides does not save any books.

**Owners.** Use a card-capable Mini with a readable card. Obtain a trusted Mini `.lrpack` locally and check the right to redistribute each edition, including translations and illustrations. Keep required attribution and license notices with the files. A free download alone does not establish permission to share.

1. On owner Wi-Fi, open **Content**. Check available space, select the pack under **Package file** and choose **Send to the Mini**. A loose book or ordinary ZIP cannot be loaded here.
2. Wait for file checks. Review the package ID, version and contents. Choose **Publish** only when permitted and available. Unapproved packages stay private. Unchanged copies approved earlier can return automatically after verification.
3. Check the guest preview for the expected title and format. If a file is missing, check the card and publication status before sending another copy.

**Pack authors.** Give the collection a recognizable title and each edition a title, source, license, verification date and useful keywords. Use `download` for `.epub` and `document` for browser-readable `.pdf` or `.txt`. Use lowercase extensions. Include `mini` in the [manifest](../../liferaft-shared/schemas/content-manifest.json) compatibility list and check any minimum Mini version. The [index](../../liferaft-shared/schemas/content-index.json) allows up to 200 items. The firmware limits the card library to 32 packages, with up to 256 listed files and a 96 KiB manifest per package. Uploads reserve the smaller of 16 MiB or one sixteenth of card capacity. These ceilings do not guarantee that a pack fits.

## Sharing local preparedness files

On a card-capable Mini, use a reviewed Mini package and the existing owner **Content** controls. Keep static preparedness instructions and contact directories separate from dated reports. Mark a directory as a reference in its title and include the area, source and review date in the file. A listing does not establish proximity, safe access or open beds.

For a past observation, put the observation time, time zone and area in the file itself. In the index, use `source.date` for the source date, `verified` for the review date and `expires` for the last calendar day to list the item. The guest page compares UTC dates using the Mini clock or the phone clock when unavailable. These fields cannot enforce an hourly cutoff or update copies already saved. Keep live alerts and current shelter availability out of these packs.

Review permission before publishing. Check the guest preview and a saved copy offline. The built-in guides need no card.

## Building and testing the pages

| Folder | What it is |
|---|---|
| `src/` | Production source |
| `demo/` | Invented data and the pretend Mini, for tests and the labeled demonstration. Never in a production build |
| `tools/surfaces.json` | Which files each page may contain. Nothing else gets in |

Commands, from the repository folder. Keep build output outside of folders that a cloud copies.

    node liferaft-mini/frontend/tools/build.js --out FOLDER            production
    node liferaft-mini/frontend/tools/build.js --out FOLDER --demo     demonstration
    node liferaft-mini/frontend/tests/test-texts.js                    texts and translations
    node liferaft-mini/frontend/tests/verify-build.js FOLDER           inspects a production build
    node liferaft-mini/frontend/tests/test-contract.js FOLDER          access rules over HTTP
    node liferaft-mini/frontend/tests/browser-tests.js --build FOLDER  all pages in Edge or Chrome
    node liferaft-mini/frontend/tests/test-demo.js DEMO_FOLDER         the demonstration
    node liferaft-mini/frontend/tools/test-device.js FOLDER            pretend Mini to try by hand

These tests use a pretend Mini on a computer. They say nothing about a real board or real phones.
