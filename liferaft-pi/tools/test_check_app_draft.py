"""Run python3 -I tools/test_check_app_draft.py. Only fictional text is used."""
from pathlib import Path
import subprocess
import sys
import unittest

TOOL = Path(__file__).with_name("check_app_draft.py")
SAMPLE = b"""name = "Moonleaf Atlas"
platform = "Android"
version = "1.2"
description = "Fictional map viewer"
publisher = "Example Press"
source = "Example Press release notes 1.2"
rights = "Fictional permission record"
expected_sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
"""


class Draft(unittest.TestCase):
    def run_check(self, data, success=False):
        result = subprocess.run([sys.executable, "-I", str(TOOL)], input=data,
                                capture_output=True, timeout=5)
        self.assertEqual(result.returncode, 0 if success else 1, result.stderr)
        self.assertNotIn(b"Traceback", result.stderr)
        if success:
            self.assertIn(b"Nothing shared", result.stdout)
            self.assertIn(b"syntax only", result.stdout)
        else:
            self.assertTrue(result.stderr)
            self.assertFalse(result.stdout)

    def test_valid_and_changed_drafts_never_approve(self):
        self.run_check(SAMPLE, True)
        self.run_check(SAMPLE.replace(b"0123", b"abcd"), True)
        self.run_check(SAMPLE.replace(b"viewer", b"reader"), True)

    def test_required_fields(self):
        for line in SAMPLE.splitlines():
            self.run_check(SAMPLE.replace(line, b""))

    def test_no_authority_or_path_fields(self):
        for field in (b"approved", b"shared", b"verified", b"path", b"command"):
            self.run_check(SAMPLE + field + b' = "yes"')

    def test_bad_input(self):
        for bad in (b"\xff", b'name = "Duplicate"', b'[extra]', b'x = '+b'['*2000+b']'*2000):
            self.run_check(SAMPLE + bad)
        for value in (b'false', b'[]', b'"  "', b'"Line\\nBreak"', b'"X\\u202eY"'):
            self.run_check(SAMPLE.replace(b'"Moonleaf Atlas"', value))
        self.run_check(SAMPLE.replace(b"Android", b"Unknown"))
        self.run_check(SAMPLE.replace(b"0123", b"012"))
        self.run_check(SAMPLE.replace(b"0123", b"0ZZZ"))

    def test_byte_boundaries(self):
        full = SAMPLE.ljust(8192)
        self.run_check(full, True)
        self.run_check(full + b' ', False)
        name = "é".encode() * 40
        self.run_check(SAMPLE.replace(b"Moonleaf Atlas", name), True)
        self.run_check(SAMPLE.replace(b"Moonleaf Atlas", name+b"x"))


if __name__ == "__main__":
    unittest.main()
