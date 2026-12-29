import json
from pathlib import Path
import subprocess
import unittest

from kiwix_metadata import kiwix_rows, preview_bytes

URL = "https://lb.download.kiwix.org/zim/example/fictional_math_2025-01.zim"
SUMS = {URL + ".sha256": b"a" * 64 + b"  fictional_math_2025-01.zim\n"}
ENTRY = f"""<entry><id>urn:uuid:12345678-1234-4234-8234-123456789abc</id>
<title>Fictional math &amp; puzzles</title><category>example</category>
<author><name>Example</name></author><dc:issued>2025-01-12T00:00:00Z</dc:issued>
<link type="text/html" href="https://browse.library.kiwix.org/content/example"/>
<link type="application/x-zim" rel="http://opds-spec.org/acquisition/open-access"
 href="{URL}" length="1234"/></entry>"""
FEED = f"""<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
<title>Example</title><itemsPerPage>1</itemsPerPage>{ENTRY}</feed>"""


class Metadata(unittest.TestCase):
    def test_preview(self):
        rows = kiwix_rows(b'<?xml version="1.0" encoding="UTF-8"?>' + FEED.encode(), SUMS)
        self.assertEqual(rows[0]["title"], "Fictional math & puzzles")
        self.assertEqual(rows[0]["links"][0]["href"], URL)
        self.assertNotIn("rights", rows[0])
        cli = Path(__file__).resolve().parents[2] / "liferaft-depot" / "preview-sources.js"
        result = subprocess.run(["node", str(cli), "math"], input=preview_bytes(rows),
                                capture_output=True, check=True)
        for label in ("Rights review required", "1234 bytes", "file unverified", "a" * 64):
            self.assertIn(label.encode(), result.stdout)

    def test_forbidden_markup(self):
        for prefix in ('<!DOCTYPE feed>', '<!DOCTYPE feed [<!ENTITY sample "text">]>',
                       '<!DOCTYPE feed SYSTEM "urn:example">', '<?test example?>'):
            with self.assertRaises(ValueError):
                kiwix_rows((prefix + FEED).encode(), SUMS)

    def test_bad_feed(self):
        for data in (None, b" " * 262145, b"\xff", b"<feed>", FEED.encode("utf-16"),
                     FEED.encode("utf-16-le"), b'<?xml version="1.0" encoding="ISO-8859-1"?>' + FEED.encode(),
                     FEED.replace(ENTRY, ENTRY * 65).encode()):
            with self.assertRaises(ValueError):
                kiwix_rows(data, SUMS)

    def test_shape_and_edition(self):
        for before, after in (("2005/Atom", "invalid"), ("<entry>", '<entry approved="true">'),
                              ("<entry>", "<entry><rights>ok</rights>"), ("</entry>", "<title>x</title></entry>"),
                              ("urn:uuid:", "bad:"), ("1234\"", "0\""), ("2025-01.zim", "latest.zim"),
                              ("lb.download.kiwix.org", "example.invalid"), ("</feed>", ENTRY + "</feed>"),
                              ("Fictional", "x" * 121), ("<category>", "<category><name>x</name>")):
            with self.subTest(after=after), self.assertRaises(ValueError):
                kiwix_rows(FEED.replace(before, after).encode(), SUMS)

    def test_sidecar_binding(self):
        key, value = next(iter(SUMS.items()))
        for sidecars in ({}, {key + "x": value}, {key: value.replace(b"01", b"02")},
                         {key: value * 2}, {key: b"x" * 309}, {key: value, "extra": value}):
            with self.assertRaises(ValueError):
                kiwix_rows(FEED.encode(), sidecars)

    def test_limits_and_duplicate_source(self):
        different_id = ENTRY.replace("12345678-", "87654321-")
        for bad in (FEED.replace(ENTRY, ENTRY + different_id),
                    FEED.replace("</entry>", '<link type="text/html"/>' * 15 + "</entry>"),
                    FEED.replace("1234\"", "9007199254740992\""),
                    FEED.replace("example/fictional", "x" * 301 + "/fictional"),
                    FEED.replace("Example", "x" * 4097)):
            with self.assertRaises(ValueError):
                kiwix_rows(bad.encode(), SUMS)

    def test_catalog_filename_limit(self):
        original = URL.rsplit("/", 1)[1]
        limit = "x" * (200 - len(original)) + original

        def read(name):
            feed = FEED.replace(original, name).encode()
            key = URL.replace(original, name) + ".sha256"
            checksum = b"a" * 64 + b"  " + name.encode() + b"\n"
            return kiwix_rows(feed, {key: checksum})

        self.assertEqual(len(limit.encode()), 200)
        self.assertEqual(read(limit)[0]["links"][0]["href"], URL.replace(original, limit))
        # The provider filename allowlist also excludes non-ASCII at either size.
        for name, size in (("x" + limit, 201), ("é" + limit[2:], 200), ("é" + limit[1:], 201)):
            with self.subTest(size=size, prefix=name[0]):
                self.assertEqual(len(name.encode()), size)
                with self.assertRaisesRegex(ValueError, "edition URL"):
                    read(name)

    def test_multilingual_preview_bytes(self):
        entries, sums = [], {}
        for n in range(64):
            name = f"fictional_math_{n:02}_2025-01.zim"
            href = URL.rsplit("/", 1)[0] + "/" + name
            entry = ENTRY.replace("12345678-", f"{n:08x}-").replace(URL, href)
            entries.append(entry.replace("Fictional math &amp; puzzles", "数é" * 60))
            sums[href + ".sha256"] = b"a" * 64 + b"  " + name.encode() + b"\n"
        feed = FEED.replace(ENTRY, "".join(entries)).replace(">1</itemsPerPage>", ">64</itemsPerPage>")
        rows = kiwix_rows(feed.encode(), sums)
        self.assertEqual(len(rows), 64)
        self.assertGreater(len(json.dumps(rows).encode()), 65536)
        payload = preview_bytes(rows)
        self.assertLessEqual(len(payload), 65536)
        self.assertEqual(json.loads(payload), rows)
        cli = Path(__file__).resolve().parents[2] / "liferaft-depot" / "preview-sources.js"
        for size in (len(payload), 65536, 65537):
            with self.subTest(size=size):
                result = subprocess.run(["node", str(cli)], input=payload.ljust(size), capture_output=True)
                if size <= 65536:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(result.stdout.count(("数é" * 60).encode()), 64)
                else:
                    self.assertEqual(result.returncode, 1)
                    self.assertEqual(result.stdout, b"")

    def test_serializer_limit(self):
        rows = [{"title": "é"} for _ in range(64)]
        remaining = 65536 - len(preview_bytes(rows))
        rows[0]["title"] += "x" * remaining
        self.assertEqual(len(preview_bytes(rows)), 65536)
        rows[0]["title"] += "x"
        with self.assertRaisesRegex(ValueError, "preview batch"):
            preview_bytes(rows)
