# Prepare an offline postal list

Use this Linux tool from `liferaft-pi` to prepare **one country** in a private, offline working directory. The separate owner area lookup reads `areas-CC.tsv` from its private state folder. This tool performs no download, device transfer, guest sharing or address geocoding. No data is included. Without a compatible list the area lookup offers manual entry.

## Review the source

Use a licensed, trusted country extract. For the [GeoNames postal format](https://download.geonames.org/export/zip/), check the current readme, country exceptions and any additional credit requirements. Record the exact source URL, edition or dated revision, licence with version, attribution including required links and any modifications. Carry the credits and applicable notices with every permitted distribution. The receipt alone may not satisfy display or other obligations.

Validate the supplier's archive separately. Obtain the expected SHA-256 and row count of the **uncompressed, prepared TSV** from an independently reviewed record. If conversion or filtering is needed, record what changed and pin the resulting bytes. A digest only identifies the input. The tool cannot establish provenance, legal rights, completeness or precision.

## Input contract

Supply one UTF-8 file without a header or BOM. Use LF or CRLF including a final newline. Each row has exactly 12 tab-separated columns, including empty optional fields.

1. Country code from `crates/core/src/countries.txt`, uppercase, identical on every row
2. Postal code as text, preserving leading zeros and internal spaces
3. Locality
4. First administrative name
5. First administrative code
6. Second administrative name
7. Second administrative code
8. Third administrative name
9. Third administrative code
10. Latitude in decimal degrees, −85 to 85
11. Longitude in decimal degrees, −180 to 180
12. Accuracy, empty or one digit from 1 through 6

Columns 1–3 and 10–11 are required. Use ordinary signed decimal notation without exponents. Remove outer whitespace and control or format characters. The combined locality and first administrative name, with comma and space when present, must fit 80 characters. Limits are 16 MiB, 200,000 rows, 2,048 bytes per row excluding line endings and 512 characters per metadata field.

Bytes and row order are preserved. Repeated postal codes can refer to several places. The companion lookup collapses identical label and coordinate pairs, offers distinct matches for explicit confirmation and requests refinement above eight matches. A point is approximate. It cannot establish a street address or local map coverage.

## Check first, then activate locally

Run with Python 3.10+ and supply your reviewed values in the environment. Never include a personal address or owner search in these fields.

```bash
python3 tools/prepare_areas.py "$TSV" --country "$CC" --rows "$ROWS" \
  --sha256 "$SHA256" --source "$SOURCE" --revision "$REVISION" \
  --license "$LICENSE" --attribution "$CREDITS"
```

This checks the input and prints a JSON summary without writing a list. Review it. Repeat the same command with `--activate-in "$PRIVATE_STAGE"` to install in that directory only. Use an existing directory owned by the current account with mode 0700 and trusted parent directories. Keep it separate from guest content. Use a local filesystem that supports directory locks, hard links, atomic rename and file and directory sync. Keep other writers out during preparation.

The tool locks the directory, writes private temporary files and checks staged bytes. It commits a digest-specific `areas-CC-SHA256.json` receipt before the TSV. The TSV is the sole activation point. Match the active TSV digest to the corresponding receipt. A receipt by itself does not indicate activation.

To replace an existing file, keep a backup and also supply `--replace-sha256 "$CURRENT_SHA256"` using the reviewed current TSV digest. Conflicting metadata for identical bytes is refused. A failed operation before the switch leaves the previous TSV intact. An interruption can leave temporary files or unused receipts. A failure after the switch may leave the complete new list active with durability uncertain. Verify the active digest and receipt before retrying. To roll back, prepare the backed-up TSV with its original metadata and the current digest as the replacement guard.

Run fictional checks with `python3 -B tools/test_prepare_areas.py -v`.
