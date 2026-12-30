# Prepare a private book catalog sample

Conditional on the local Gutenberg CSV reader in [BOOKS.md](BOOKS.md).
This offline helper prepares metadata on a computer. It does not download
books, activate a Hub index or change any guest settings.

Use Node.js 24 on a POSIX computer. In a trusted, owner-only working directory
(mode 0700) outside every served or synced folder, use a local filesystem
that supports directory sync. Keep exclusive control of this folder. Run
only one writer at a time. The helper does not lock out other processes.
Run the following with
the actual local paths. Use the weekly CSV or its gzip copy.

```sh
node /path/to/liferaft-depot/hub-book-pages.js --prepare < /path/to/pg_catalog.csv.gz
```

The command accepts no search terms. It creates a fresh books- directory
with a random suffix, numbered JSON Lines files and manifest.json. Files are
created read-only for the owner. Keep the printed manifest SHA-256 separately
with the source and retrieval date. Repeat explicitly to refresh. Review the
new receipt before selecting any replacement. A failed preparation never
selects a snapshot. Keep incomplete .draft- folders out of use.

The helper syncs each page and manifest, then the draft directory before
renaming it. A success receipt follows a successful parent directory sync.
If that final sync fails, the new directory may be visible but its durability
is uncertain. Keep using the previous snapshot. Prepare a fresh snapshot
and check its receipt before switching.

Check scanned, excluded (other media), invalid (reader validation), skipped
(outside the Hub schema) and retained counts. No usable rows means failure.
A catalog digest identifies the supplied metadata bytes, not the publisher
or any individual book. Each edition still needs a separate check of its
format, size, license, local rights, protection and integrity.

## Read one page

The proposed consumer must use a trusted owner-controlled folder and regular
files only. Limit reads before allocation to 64 KiB for the manifest and
2 MiB per page, rejecting excess. Number files starting at 1. Never take
paths from metadata. Call `verifyPage(manifestBytes, retainedManifestHash,
pageNumber, pageBytes)` before using a page. The function returns the
validated buffer or throws. Keep the last good snapshot on error.

Version hub-gutenberg-text-v1 holds only unknown-rights Text metadata.
Each page has up to 4,096 rows and each line up to 8,192 bytes before LF.
A preparation allows up to 128 pages. Page boundaries are ID ordered.
The current Rust candidate accepts one projected page in memory. Searching
all pages would require a separate native reader that checks each page,
releases it before loading the next and reports any incomplete search.
There is no native mount or dashboard import here.

The existing reader materializes the supplied catalog on the preparation
computer. Its input limits are 48 MiB unpacked and 12 MiB compressed.
Paging bounds the resulting files, not the memory needed to prepare them.
Run `node --test liferaft-depot/hub-book-pages.test.js` from the repository root.
