# Find books in a local catalog

Use Node.js 24 from the repository root. Supply a local copy of the weekly [Project Gutenberg metadata catalog](https://www.gutenberg.org/ebooks/offline_catalogs.html). The command accepts pg_catalog.csv or pg_catalog.csv.gz on standard input. It reads no book files and contacts no services.

```sh
node liferaft-depot/preview-books.js --topic children --genre adventure --language en < pg_catalog.csv.gz
node liferaft-depot/preview-books.js --topic religion --language es < pg_catalog.csv
node liferaft-depot/preview-books.js --tradition Buddhism --tradition Judaism --translation translation < pg_catalog.csv
```

Search returns 25 records per page, ordered by Gutenberg ID. Add `--page 2` for the next page. Use `--search` for words across title, author, translator and headings. `--topic` recognizes English heading hints for religion, children, education or fiction. These hints can miss books and do not rate age suitability. `--genre` matches a heading fragment. Repeat `--tradition` to match any of the supplied phrases in titles or headings. Use it without a topic for broader results. `--translation` matches wording in titles, headings or listed translators. Check the exact translation on the edition page. All other filters intersect.

Queries stay local. The tool saves no preferences. Shell history and process listings may retain command arguments. For sensitive searches use the in-memory API `searchBooks(bytes, filters)` in book-catalog.js with a tradition array. No belief profile is inferred.

The CSV has no file or licensing fields. Formats, rights and file sizes remain unknown. Maximum input is 48 MiB unpacked or 12 MiB gzip, up to 150,000 rows. Duplicate IDs and malformed CSV stop the search. A display note flags removal of soft hyphens, zero-width spaces and direction marks or replacement of legacy U+0097 and U+009C controls. Check the edition by ID. Other unusable labels are counted and skipped.

## Check a local catalog before choosing a book

Keep the source URL, retrieval date and full SHA-256 of the catalog with
your private copy. A locally calculated hash identifies that snapshot.
It cannot authenticate the publisher or verify a book.

From the repository root in a shell with input redirection, preview the
first page of the local weekly catalog with Node.js 24.

```sh
node liferaft-depot/preview-books.js --page 1 < pg_catalog.csv.gz
```

Check **Local preview** for the match and input counts. A catalog includes
other media besides Text. Counts can change between editions. If the input
fails, check the file and the limits above. The command reads the catalog
again on each run. It creates no permanent index or Command library entry.

## Optional format search

Supply one local [Gutendex](https://gutendex.com/) /books JSON page or an array of up to 64 distinct pages, 4 MiB total. Gutendex is an independent index. Only Text records with copyright set to false appear. That declaration covers US public domain only. Format filters use MIME declarations and cannot verify availability or DRM status.

```sh
node liferaft-depot/preview-books.js --gutendex --language en --format epub < books.json
node --test liferaft-depot/preview-books.test.js
```

Use epub, pdf or txt. File and pagination URLs are discarded. Only the edition landing page is displayed. The search never generates a signed Depot entry or a Kiwix ZIM.

## Before any acquisition

Every result requires review of the specific edition, translation, commentary, illustrations, local rights, redistribution terms and DRM status. Block restricted or uncertain items. Follow [provider access rules](https://www.gutenberg.org/policy/robot_access.html) and [permissions](https://www.gutenberg.org/policy/permission.html). Do not automate website pages or follow supplied file links.

A future download stage needs explicit item approval and an authorized machine or mirror source, HTTPS host and redirect checks at each hop, bounded time and storage, trusted exact size and SHA-256, file type and integrity verification, and private staging with cleanup. Guest sharing requires a separate decision. No download or sharing stage is enabled here.

## Review one result by ID

1. Keep the Gutenberg ID and **Review this edition** link. Opening that
   page contacts the provider. Check the title, language, translator and
   edition there, especially after **Display adjusted**. **Issued** is
   the Gutenberg release date.
2. Record the exact file source, format, byte count, trusted file checksum
   if available, license, credits and local permission for the intended use.
   The weekly CSV leaves rights, format, size and checksum **unknown**.
   Never substitute the catalog hash or another edition’s file details.
3. Confirm permission to obtain and keep this version before manually
   requesting a private copy through an authorized channel. Keep it outside
   shared folders. Check available space, compare the exact file with the
   trusted digest and test offline reading. Mark a missing digest unverified.
   Stop on a mismatch. A private copy alone gives no permission to share.
4. Only after confirming redistribution rights, follow the
   [Full Hub file and reader steps](../liferaft-docs/OFFLINE_LEARNING.md#add-a-lesson-learners-can-find)
   for an authorized PDF or EPUB. A [Kiwix archive](../liferaft-docs/OFFLINE_LEARNING.md#read-a-book-on-a-configured-full-hub)
   needs its own source and reader. Review **What Guests See** separately
   before choosing **Save what guests see**.
