# Life Raft, the hub

Life Raft turns a Raspberry Pi 4 into an offline library, street map, guest Wi-Fi page
and LoRa radio hub for emergencies. The hub is designed for offline use. Preparing the PC preview requires internet access for the initial dependency download.
Created by Robel.

This is development software. Much of it has been tried with test programs and
pretend devices, not on real ones. It does not replace emergency services.

## Try it on your computer

**Use empty folders or fictional samples only. Keep real files out of the demo.**
Before starting, check the document and archive paths in
[settings](tools/dev/settings.sh) and any `LIFERAFT_DOCUMENTS` or
`LIFERAFT_ARCHIVES` overrides. Changing `LIFERAFT_LIBRARY` does not redirect
`library/maps`, `build/text` or `build/apps`. Check those folders separately.

In this source version, a new preview starts with no optional library items
selected for guests by default. Earlier previews may have shared the whole
catalog. Even a separate workspace can reuse your account’s saved selections.
Review **What Guests See** on every launch. If settings cannot be read,
stop and check them.

Use `--share-all` only to intentionally share the entire fictional catalog
in a demo. Omitting it later does not undo a saved selection. A fresh Pi
with no previous choices still starts with Essentials and street maps selected.

Linux, or Windows with Ubuntu in WSL, with Rust and curl. In Ubuntu, in this folder:

```bash
cargo fetch                                   # once, with the internet
mkdir -p library/documents library/archives   # leave empty for the demo
bash tools/preview.sh
```

On Windows, `Try Life Raft 2.cmd` does the last step. The guest page is at
http://localhost:8090, the dashboard at http://localhost:8443, and the page that
says its password is in front of you when you sign in.

- The Wi-Fi and the radios are pretend.
- The preview reads the library folders without changing them.
- Your choices are kept in `~/.cache/liferaft/try` inside Ubuntu.
- With the Kiwix server for this computer (`kiwix-tools_linux-x86_64-*.tar.gz`) in
  `library/tools`, the preview can open compatible fictional Kiwix test archives.

## Prepare regional resources

**On a configured Full Hub**, choose a country in setup to review local
content. Changing country does not download files or clear previous map choices.

In **Settings** → **Where this hub is** → **Change** (or **Set it up**),
choose **Country**. Without a [local list](#prepare-an-optional-local-area-list),
leave the lookup blank, open **Enter a locality manually**, enter a town or
region and choose **Next**. Never enter a street address.

With a list, use **ZIP, postal code or locality (optional)** → **Next**.
Postal codes ignore spaces and ASCII letter case. Town names match in full
regardless of case. If there is no match or more than eight distinct
matches, choose **Search again**
or **Enter a locality manually** → **Review this area**.

Check the town and region before choosing **Confirm this area**. Locations
are approximate. Map suggestions use only the listed bounds. Always
[check actual coverage](../liferaft-docs/OFFLINE_STREET_MAPS.md#check-a-configured-full-hub).
Confirmation only opens settings review. Saving keeps the area label and
discards the search and coordinates.

- **Before either Save button**, check **Street maps to share with guests** if shown.
  Untick any map you do not intend to share. **Save and review guest sharing**
  saves checked maps for guests before opening **What Guests See**.
- The total under **Other library files** is the size of files already on
  the Hub, excluding street maps. For [available upload space](../liferaft-docs/CONTENT_STORAGE.md#find-the-usable-space),
  open **Library** → **Add your own files** or **Your own files** after setup.
  Compare “There is room for … more” with the file size before choosing an
  edition. After sharing an approved file, [check it offline as a guest](../liferaft-docs/GUEST_OFFLINE_CHECK.md#check-shared-extras).

1. Check the source, date, area and language. Check the provider's terms for offline use, attribution and sharing. See the [redistribution guide](../liferaft-docs/LICENSING_AND_REDISTRIBUTION.md). Browse [candidate regional resource sources](../liferaft-docs/REGIONAL_RESOURCE_SOURCES.md).
2. Check free space and confirm that the local reader supports the file format.
3. For fictional preview samples only, put compatible documents in `library/documents`, archives in `library/archives` and street maps in `library/maps`. [Depot](../liferaft-depot/README.md) plans packages separately and does not populate these folders.
4. Refresh the text copies or place lists as described [below](#change-the-words). Open a sample offline and try a search.

### Prepare an optional local area list

The Hub maintainer can [check and prepare one country’s postal list](tools/POSTAL_AREAS.md)
offline on Linux. No dataset or device installer is included. Activation
writes only to the chosen folder. For the [Hub reader](crates/app/src/owner/area.rs)
to use the list, the maintainer must put the verified `areas-CC.tsv`
in the Hub’s private state directory (default
`/var/lib/liferaft/state`, or `state` under `--data`). Replace `CC` with the
selected uppercase country code, for example `areas-US.tsv`. Keep this
file out of the guest library. Record the trusted source, revision and
coverage. Check that the license permits your use and keep required credits.

Coverage varies by extract. The US and German samples excluded some rows.
The Canadian sample used postal prefixes only. A full code can therefore
return no match. Try the listed prefix or town and check the approximate
result before choosing **Confirm this area**. Street addresses are unsupported.

Use a nonempty regular UTF-8 file, no symlink, up to 16 MiB. Each row
must fit in 2,048 bytes. Use GeoNames postal format without a header,
with exactly 12 columns separated by 11 tabs. Keep empty columns in place.

1. **Columns 1–3** — matching country code, postal code as text (keep leading zeros), place name. All three are required.
2. **Columns 4–9** — administrative name and code for each of three levels, in order. Keep the combined label (`Town, Region` or `Town`) within 80 characters without control characters.
3. **Columns 10–12** — latitude (−85 to 85), longitude (−180 to 180), accuracy. Use decimal degrees. The reader ignores accuracy.

If the Hub cannot read the list, check the whole file for malformed rows
and mixed countries. One bad row can prevent lookup even for another town.

## Open it

| On | Address | What opens |
|---|---|---|
| Guest Wi-Fi "Life Raft Guest" | `http://liferaft/` or `http://192.168.50.1/` | The guest page. Many phones open it by themselves |
| Private Wi-Fi "Life Raft" | `http://liferaft/` or `http://192.168.51.1/` | Your dashboard. The first time, it explains the certificate |

The name works because the hub answers all questions for names on its own Wi-Fi.
No domain, no Cloudflare and no internet is involved. If the name does not resolve,
connect to the intended Life Raft Wi-Fi and try the corresponding numeric address
in the table. Access depends on the hub and your phone's network connection.

## Put it on a memory card

The card needs more than the source: the Raspberry Pi OS Lite image, the Kiwix server
for the Pi, your library and street maps, radio software and phone apps made by the
scripts in `tools/`, and your own update key:

```bash
cargo run --offline -p liferaft -- new-key --out keys
sudo bash tools/make-card.sh --check --empty-card   # lists what is missing
```

The check looks for the `build/text` directory and tools including
`aarch64-linux-gnu-gcc`. It reports free space and checks for prerequisites.
It does not build or write a card.

Keep `keys/updates.private` to yourself and keep a copy somewhere safe: whoever has it
can change your hub. Making and writing a card has not yet been tried from a fresh copy
of this source, so treat it as experimental and use a card with nothing on it.

Later versions come as one signed file that you give to the dashboard, under Hub. The
hub goes back to the version before if the new one doesn't work.

## If you forget a password

| What is gone | What helps |
|---|---|
| The dashboard password | One of your recovery codes. Type it where the password goes, then choose a new password. Make and print the codes under Settings while you still know the password |
| The recovery codes too | `tools/new-password.sh` in Ubuntu on Windows, with your `keys/updates.private`. It makes a one-time password and a small file for a USB drive named `MEDIA` that you plug into the hub |
| The update key too | Nothing brings the dashboard back; make a new card |
| The passphrase of the vault or of the Incident Desk notebook | Nothing. Both are encrypted with it, also in every backup |

These things protect the dashboard, not the card. Somebody who takes the memory card out
can read everything on it except the vault and the notebook.

## Modes and checklists

On the page "Mode" you tell the hub what is going on: normal, outage, emergency, power
saver, travel or recovery. Each mode changes a few fixed things, and the page names all of
them. The hub may suggest a mode, but it never changes it by itself, and no mode turns on
guest Wi-Fi or sends a radio message. What each one does is in `crates/core/src/mode.rs`.

The page "Checklists" has eleven lists, each step with the official page that it comes
from. They are in `content/checklists.toml`. What you add to them, such as who does what,
belongs to the notebook of the Incident Desk and is sealed with its passphrase.

## Music and videos

The dashboard has a page "Music and videos". It plays MP3, M4A, M4B, and MP4 with
H.264, exactly as they are, because the hub never converts a file.

- **On the memory card:** add files on the page "Your own files". They are private
  until you tick them on the Share page.
- **On a USB drive:** name the drive `MEDIA` (exFAT is best) and plug it in. Only the
  dashboard shows it, and the hub only reads it. Use an SSD or a memory stick.
- **Limits:** 3 phones with videos and 8 with sound on the private Wi-Fi, 2 and 6 on
  the guest Wi-Fi, and a steady pace for each, so the guides stay quick. All of it is
  off while the hub saves power.
- **Check offline playback:** With power saving off and no internet connection,
  open a sample on the device you plan to use. Check that playback starts and
  the time advances.

To simulate a drive with a fictional sample folder, add `--drive FOLDER` to `tools/preview.sh`.

## Answers by radio

People who are miles away don't have your Wi-Fi, but their LoRa radio may still
reach the one on the hub. The dashboard has a page for that under Messages, called
"Automatic answers". Both parts of it are off until you turn them on, for each radio.

- **For everybody:** somebody sends the hub's radio a direct message with a question
  mark and a word, such as `?water` or `?agua`. A short form of the guides comes back,
  or the notices that you have posted. Guests see how to do that on a page of their
  own, with a code to scan.
- **For one person:** they hear about it when the hub loses its power, when its battery
  runs low, or when a part of it stops. They can send `?status` to ask how it is.
- **Limits:** nothing ever goes to a channel, and one person gets at most 10 answers in
  10 minutes, so the air stays free.

The words and their texts are in `content/answers.toml`.

## What is where

| Folder | What it holds |
|---|---|
| `content/` | The words: guides, phone numbers, notices, titles, English and Spanish text |
| `web/` | Page layouts, styles and the small scripts |
| `crates/core/` | The rules, without any hardware: sharing, notices, search, street map, Wi-Fi, health, updates, backups, radio languages |
| `crates/app/` | The program: device control, guest page, dashboard, radios, text screen, preview |
| `image/` | How the memory card is made, and its tests in a pretend Pi |
| `tools/` | The card tools, the preview, and what makes the files in `build/` |

## Change the words

Edit the files in `content/`, then start the preview again. It refuses to start
if a page has no source, a language is missing or a number can't be dialed.

For phone numbers, edit `content/contacts.toml`. The top of the file lists the
official page for each number. Set `checked` to the day you compared them all.

For text copies, put files directly in the documents folder and use lowercase
`.pdf` or `.html` extensions. Give each file a different name before the extension, ignoring letter case.
For example, `town.pdf` and `town.html` both write to `town.txt`.

For PDFs, Ubuntu needs `pdftotext` installed.
After adding or replacing documents, refresh the text copies in Ubuntu.
If you set `LIFERAFT_LIBRARY`, use its `documents` and `archives` subfolders
instead of the defaults in step 3. Replace `"library/documents"` below with
the quoted path to the documents folder used by the preview. Explicit
`LIFERAFT_DOCUMENTS` or `LIFERAFT_ARCHIVES` paths take precedence.

```bash
python3 tools/make_text.py "library/documents" build/text
```

Street maps require PMTiles v3 with a gzip-compressed index and gzip-compressed
vector tiles. The reader cannot open raw `.osm.pbf` files directly.
Before choosing an archive, check its coverage and the date of the map data
if available. The reader rejects a maximum zoom above 24 or a minimum zoom
higher than the maximum. Zoom levels alone do not guarantee street coverage.

The preview and the place-list tool both look for street maps in `library/maps`,
even when you set `LIFERAFT_LIBRARY`. After adding or replacing a street map,
rebuild its place lists in Ubuntu:

```bash
bash tools/dev/places.sh
```

## Check it

In Ubuntu, `cargo test --offline` runs the tests of the program. `Test Life Raft.cmd`
runs the quick tests, and `Run automated tests.cmd` adds the tests in a pretend Pi,
which need root in Ubuntu, QEMU and the card files, and take about 45 minutes.
