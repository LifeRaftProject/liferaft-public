# Choose an offline lesson or reference

Start with one thing a learner should be able to do offline, such as read
a short story, practice fractions or review algebra. Choose by reading
level and subject. You can use the same lesson across regions.

## Read a book in the Full Hub computer preview

**Use only files cleared for guests.** The [preview launcher](../liferaft-pi/tools/preview.sh)
can share the entire catalog on first start. Keep private files outside it.

1. While connected, search the [Kiwix library](https://library.kiwix.org/)
   for a school subject or Wikipedia collection. For a separate reference,
   look for a [Wikipedia medical collection](https://www.mdwiki.org/wiki/WikiProjectMed%3AInternet-in-a-Box/Content)
   in ZIM format. An Android app cannot serve as the book file.
   Use offline medical material as general reference, not diagnosis or treatment advice or a substitute for qualified care; check the edition date.
2. Check a sample article, edition date, language, included images and file
   size. Check [permission to share](LICENSING_AND_REDISTRIBUTION.md) for
   the specific edition and its media. Keep its source, credits and license.
   If rights are unclear, leave it out.
3. Follow the [computer preview setup](../liferaft-pi/README.md#try-it-on-your-computer).
   With the preview stopped, save one complete `.zim` directly in
   `liferaft-pi/library/archives`. For the default x86-64 Linux preview,
   place the [Kiwix server tools](https://get.kiwix.org/en/faq/) archive
   `kiwix-tools_linux-x86_64-*.tar.gz` in `liferaft-pi/library/tools`.
   Create missing folders. Compare each available publisher checksum
   before starting. Stop on a mismatch.
4. From `liferaft-pi`, run `bash tools/preview.sh`. At `http://localhost:8443`
   open **What Guests See**, review all selections and choose **Save what guests see**.
   An unfamiliar book may appear under its [filename without the extension](../liferaft-pi/crates/core/src/catalog.rs).
5. Disconnect internet and keep the preview running. In a fresh browser
   session open `http://localhost:8090`. Find the book, open an article
   and follow a second internal link. Check images needed for the lesson.
   If the title appears but reading fails, check the server tools and book
   together. A listing alone does not confirm offline access.

For a standalone worksheet or a Mini, follow the [content checklist](REGIONAL_CONTENT_CHECKLIST.md)
for that device. The ZIM steps above apply to the Full Hub preview.

## Practice with Khan Academy in a separate player

[Khan Academy recommends Kolibri](https://support.khanacademy.org/hc/en-us/articles/202487370-How-can-I-use-Khan-Academy-without-an-internet-connection)
for disconnected videos and exercises. In Kolibri, use **Device → Channels**
and follow the [channel import guide](https://kolibri.readthedocs.io/en/latest/manage/resources.html).
Check the available channel and its terms. If permitted, import a small
topic while connected, then try a video and exercise offline in Kolibri.
Life Raft does not import Kolibri channels. Keep the lessons in that player.
