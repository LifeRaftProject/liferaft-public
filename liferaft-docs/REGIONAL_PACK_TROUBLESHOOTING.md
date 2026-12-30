# Full Hub regional packs and offline storage

A **regional pack** here means the maps, guides and local information you
choose for one area. On a configured Full Hub, prepare each file separately.
An automatic pack downloader is a proposal. This workflow provides no
live emergency status. Keep real files out of the computer demo.

[Choose an area](#choose-an-area) · [Check a file](#check-a-file) ·
[Fix a problem](#fix-a-problem) · [Check dates](#check-dates)

## Choose an area

Use the private owner dashboard. Two choices serve different purposes.

**Where the Hub is.** Open **Settings → Where this hub is**. Choose a
country and enter a ZIP, postal code or locality. **Next** checks an exact
match. For suggestions, enter at least three letters or digits and choose
**Check beginning**. Compare the locality and approximate location before
choosing **Confirm this area**. That opens a review. Saving keeps the area
label. It does not create a map plan.

If nothing fits, leave the lookup blank and choose **Enter a locality
manually**. Local lists are optional and may cover only postal prefixes.
A full code is never shortened automatically. Leave out street addresses.

> **Before saving setup**, review **Street maps to share with guests**.
> Both **Save** and **Save and review guest sharing** apply the checked maps.
> Leave private maps unchecked.

**Which areas to keep.** In **Settings → Manage map plans**, name the first
area, pick an approximate center on the local map or enter coordinates,
and set **Radius** with **Units** set to **Miles**. Kilometers are also
available. Choose **Preview area**, then **Save private plan**. Repeat for
a second area, for example *North trail* and *South trail*, each with its
own center and radius. The Hub supports up to 24 plans.

A private plan reserves no space and changes no guest permissions. Check
each area separately, even when two plans use the same file.

## Check a file

1. **Downloaded.** You have a copy on the preparation computer. Record the
   publisher, edition, coverage, terms and credits. Check permission to
   share. Compare the size and trusted checksum for the exact file. If no
   trusted checksum is available, mark the copy unverified.
2. **On the Hub.** For a book, check **Library → Your own files**. For a
   map, ask the maintainer to [prepare the map and place index](OFFLINE_STREET_MAPS.md#check-a-configured-full-hub)
   in a separate Pi build workspace. The archive goes in
   `liferaft-pi/library/maps`.
   Keep real files out of the computer demo. The upload picker cannot add
   maps. Use a Protomaps PMTiles v3 extract with a gzip index and gzip
   vector tiles. Choose **Prepare map** on its plan. Use the SHA-256
   recorded for that regional extract before copying it, then **Check and
   link privately**. This check accepts up to 512 MiB. A match checks the
   bytes. It cannot tell you which streets are covered.
3. **Indexed.** A map’s place index supports search. Try a town and a street
   separately. A map can draw even if search fails. Library title search
   can find a book without opening an article inside it.
4. **Ready for guests.** Review intended files in **Share**, choose **Save
   what guests see**, then **Preview guest page**. On guest Wi-Fi without
   internet, use a fresh browser to open a Kiwix article or zoom and pan
   near the center and edges of each map. Record what worked and any gaps.
   Mark untested areas **unchecked**.

## Fix a problem

- **No room for a book.** Under **Library → Add your own files** or **Your
  own files**, use “There is room for … more”. It already leaves 1 GB free.
  Leave a margin for rounding. Check the sending device too. Choose a smaller
  edition if needed. Resume only with the identical original file.
- **Map storage is unclear.** The plan’s linked bytes count identical
  content once at the last checks. Actual storage can include extra copies
  and indexes. If free space is unavailable, check it before continuing.
  Keep a working copy outside the Hub. Hiding a file does not free space.
- **Map missing or changed.** Check the Library and choose **Recheck file**
  if linked. Stop on a checksum mismatch. Changing the center, radius or
  units clears the link and leaves the file in the Library. Link it again
  only after checking the new area.
- **Streets draw but search fails.** Ask the maintainer to check the place
  index for this exact archive. Below maximum zoom 12 the index covers
  towns only. A higher zoom alone cannot guarantee a result.
- **A book is listed but will not open.** Check **Books and Wikipedia**
  on the guest page. Without a reader link, guests cannot open that ZIM
  on the page. Check the shared edition and reader before relying on it.

## Check dates

Keep one note per area and source. Record coverage, publisher, source data
date, expiry if supplied, copy date and last offline test. Mark missing
dates **unknown**. A recent download can contain old information. The date
beside a map credit may refer to another overlapping archive.

Expired notices are no longer current. Undated notices are unconfirmed.
A facility on a map does
not establish that it is open, accepting people or operating as a shelter.
Check current instructions from the relevant local authority separately.
