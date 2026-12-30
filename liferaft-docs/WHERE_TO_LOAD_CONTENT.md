# Where do I add content?

Use the owner page to add supported content. Guests can browse what you share.
Save the file locally while connected to the internet and check its source
and [sharing terms](LICENSING_AND_REDISTRIBUTION.md). Picking a region or
catalog entry does not download it.

**Can I sign in as the owner on guest Wi-Fi?** No. On a Mini,
[owner mode replaces the guest hotspot](SECURITY_MODEL.md#two-networks-that-never-run-together).
Wait until it is safe to interrupt guest access.

In your device’s Wi-Fi settings, join your Mini’s owner network or your
Full Hub’s private network. Open `http://liferaft/` in a new browser tab.
If you still see the guest page, check the network before signing in.

## Full Hub where owner uploads are available

Use a configured Hub with the owner controls below. If they are missing,
check the build with the maintainer. Keep real files out of the
[computer demo](../liferaft-pi/README.md#try-it-on-your-computer).
Use empty folders or fictional samples only. A fresh preview from this
source selects no optional library items for guests by default. Older
choices can persist. Review **What Guests See**.

Before uploading, keep a private record from the publisher’s page for
that exact edition. Save its URL, filename, date, byte count and any
published SHA-256. Check the license and credits for the file and its
included media. The upload form does not record these terms. If guest
sharing rights are unclear, leave the file unshared.

1. On a running Pi, join the Hub’s private Wi-Fi and open its [dashboard](../liferaft-pi/README.md#open-it).
   If you see the guest home page, check which Wi-Fi you joined.
2. Choose **Library** → **Add your own files** (or **Your own files**).
   On the dashboard this page is at `/library/own`. For a large file,
   compare its size with the [room available](CONTENT_STORAGE.md) first.
3. Under **File**, select one PDF, EPUB, Kiwix book (`.zim`), audio file
   (MP3, M4A or M4B) or video (MP4 with H.264 and AAC up to 1080p).
   If you have a trusted checksum for this exact file, enter it in
   **Expected SHA-256 (optional)**. Choose **Add it** and keep the page open.
   Resume only with the original file and the same checksum if supplied.
   Without a trusted checksum, file integrity remains unverified.
4. Check that the file appears as **private**. If authorized to share it, open
   **What Guests See**, tick the item, review all selections and choose
   **Save what guests see**.
5. On Guest Wi-Fi, try **Music and videos** for media. For a ZIM, open
   **Books and Wikipedia** and read an article offline. A title without
   a link means the guest reader is unavailable. A checksum match alone
   cannot confirm playback or reading.

**Street maps** use a separate [PMTiles preparation process](OFFLINE_STREET_MAPS.md).
Prepare real maps in a separate Pi build workspace. Never run the demo
there. Changing the library setting still leaves the demo reading
`library/maps`. The dashboard file picker cannot import street maps. **Open street map** views an existing map.

### If the Hub cannot confirm a checksum

Keep the file unshared. A full progress bar can still mean **Checking the file**.

- **The file did not match the supplied SHA-256.** Stop. Check the edition
  and [compare the local copy](MANUAL_RESOURCE_PREPARATION.md#check-the-copy)
  with the publisher’s values before starting again. Never clear the
  checksum to get past a mismatch.
- **The hub could not finish checking the file.** Retry with the original
  file and the same checksum.
- **Checksum not confirmed.** Check **Your own files** before uploading
  again. Treat any listed copy as unverified until you can confirm it.

### Before a trip, check what guests can open

- [ ] **Owner dashboard.** In **Library**, search for a word from the file’s
  title. **Title only** means the pages are not indexed. Check for **shared
  with guests** on intended items and **owner private** on others. Browse
  the file list for maps and ZIM archives. Review **What Guests See** if
  anything differs from your plan.
- [ ] **Guest device.** Start a [fresh offline session on Guest Wi-Fi](GUEST_OFFLINE_CHECK.md#start-on-local-wi-fi)
  on the device you will take. Check each item you need.
  - [ ] [PDF or EPUB lesson](OFFLINE_LEARNING.md#add-a-lesson-learners-can-find).
    In **Search the guides**, try a title word, open the result and choose
    **Open the original**. Read the intended page and check its diagrams.
  - [ ] [Kiwix book](OFFLINE_LEARNING.md#read-a-book-on-a-configured-full-hub).
    In **Books and Wikipedia**, read an article and follow an internal link.
  - [ ] [Street map](MAP_FRESHNESS.md#check-the-replacement-offline).
    Pan and zoom, then search for a known street and check its position.
    Record picture-only display separately. This checks the sampled area
    only and cannot establish route guidance.

Mark missing, failed or untested tasks as **unconfirmed**. Retest after
changes. A saved bookmark still needs a connection to the Hub.

## Mini

**Classic Mini** has built-in guides and no card slot. There is no place to
load extra packages on that model. Look for **Be prepared** on the guest page.

**Mini with a supported card slot** needs a compatible card and a complete
[Mini package](CONTENT_FORMAT.md) (`.lrpack`). Check the [board profile](DEVICE_COMPATIBILITY.md)
first. The XIAO ESP32-S3 Sense profile has emulator evidence only.

1. On the owner Wi-Fi, open **Content** → **Add a package from this phone**
   → **Package file**. Select the package, check space and choose **Send to the Mini**.
2. Keep the page open and the screen on. If interrupted, select the same
   package and choose **Continue sending** when offered.
3. Review the whole package. Choose **Publish** only when authorized and
   available. Wait for **Published**, then [check it as a guest](GUEST_OFFLINE_CHECK.md).
