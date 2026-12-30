# Will this offline file fit?

**Keep a working copy outside the device.** The Full Hub backup omits
owner-added files. The Mini settings backup omits card files and package
approvals. Check free space on the sending device too.

## Find the usable space

**Full Hub file upload.** Open **Library → Add your own files** (or
**Your own files**). Look for “There is room for … more” near the bottom.
This figure already leaves 1 GB free for the Hub. Compare it directly
with the file size. The display rounds, so leave a margin.

> With 3.4 GB free on the card, the Hub has about 2.4 GB for uploads.
> A new 2.6 GB book is about 200 MB too large. Choose a smaller edition.

**Mini package.** The Classic Mini has no card slot. For a
[card-capable Mini](REGIONAL_CONTENT_CHECKLIST.md#mini-with-a-card-slot),
open **Content** and find **Space on the card**. Under
**Add a package from this phone**, choose the Mini `.lrpack` under **Package file**. Use the estimate
shown for that selection. It already allows for the card reserve.

> The Mini sets aside one sixteenth of card capacity, up to 16 MiB
> (16,777,216 bytes). On a 512 MB card with 40 MB free, that leaves about
> 23.2 MB. A package containing 25 MB of files needs about 1.8 MB more.

The Mini estimates the files inside a new package. For a matching partial
upload it counts the remaining bytes. If no estimate appears, check card
status. A different unfinished upload can also hide the estimate. The
Mini checks space when you choose **Send to the Mini**.

**Full Hub street map.** Keep a regional `.pmtiles` archive in a separate
Pi build workspace. Use the [street map guide](OFFLINE_STREET_MAPS.md)
to check coverage on a configured Hub. Keep real maps out of the demo.
Check free space on the computer for the extract, any extra copy and the
place index. A smaller region can help. The Hub file picker and Mini
package estimate do not size this job.

## If a transfer stops

1. **Check what arrived first.** On the Mini, use **Look at the card again**
   when available. Wait for checking to finish. If the package is already
   listed, check its version before sending again.
2. **Continue only with the identical original.** Select it again on the
   Hub or choose **Continue sending** on the Mini when offered. Matching
   names and sizes alone cannot confirm identical contents.
3. **If space is still short**, choose a smaller item. To abandon an
   unfinished transfer, check its title first. **Forget it** on the Hub
   or **Discard it** on the Mini clears that partial transfer. You will
   need to start it again. On the Mini, sending a different package can
   also replace an unfinished upload.
4. **Keep working files until you have a replacement.** Hiding an item
   from guests leaves it in storage. Deleting a Mini package can break
   other packages that need it. Recheck available space before retrying.

## Verify before relying on it

[Check the local copy](MANUAL_RESOURCE_PREPARATION.md#check-the-copy)
for books and maps. Use the checksum for the exact regional extract
when checking a map copy. For Mini packages, wait for file checks to finish. Stop on a mismatch
or a damaged package. Check [sharing rights](LICENSING_AND_REDISTRIBUTION.md)
separately. On the Hub, review **What Guests See** and choose **Save what
guests see**. On the Mini, choose **Publish** only when permitted and
available. Finally, [test the actual item as a guest](GUEST_OFFLINE_CHECK.md)
without internet. Open a second page or check the intended map area.
