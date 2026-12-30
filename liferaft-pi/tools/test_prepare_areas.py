"""Only temporary fictional postal rows. Never access a live library."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import prepare_areas as pack


def row(town="Violet Cove", postal="00000", country="US"):
    return f"{country}\t{postal}\t{town}\tNorth Reach\tNR\t\t\t\t\t44.6125\t-32.3456\t4\n".encode()


def sha(data):
    return hashlib.sha256(data).hexdigest()


@unittest.skipUnless(sys.platform.startswith("linux"), "Linux preparation tool")
class Postal(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "fictional.tsv"
        self.state = self.root / "staging"
        self.state.mkdir(mode=0o700)
        self.target = self.state / "areas-US.tsv"

    def cli(self, data, *, activate=True, previous=None, ok=True, **changes):
        self.source.write_bytes(data)
        options = dict(country="US", source="Fictional Atlas", revision="fixture-1",
                       license="Test only", attribution="Fictional cartography group",
                       sha256=sha(data), rows=data.count(b"\n"))
        options.update(changes)
        cmd = [sys.executable, "-B", pack.__file__, str(self.source)]
        for name, value in options.items():
            cmd.extend(["--" + name, str(value)])
        if activate:
            cmd.extend(["--activate-in", str(self.state)])
        if previous is not None:
            cmd.extend(["--replace-sha256", previous])
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0 if ok else 2, result.stderr)
        self.assertNotIn("Violet Cove", result.stdout + result.stderr)
        if ok:
            return json.loads(result.stdout)
        self.assertEqual(result.stdout, "")

    def test_review_first_and_preserve_leading_zero_utf8_and_ambiguity(self):
        data = (row() + row() + row("Lac Étoile") + row("Glass Bay", "X0X 0X0")).replace(b"\n", b"\r\n")
        review = self.cli(data, activate=False)
        self.assertFalse(review["activated"])
        self.assertEqual(list(self.state.iterdir()), [])
        result = self.cli(data)
        self.assertTrue(result.pop("activated"))
        self.assertEqual(self.target.read_bytes(), data)
        credit = self.state / f"areas-US-{sha(data)}.json"
        self.assertEqual(json.loads(credit.read_bytes()), result)
        self.assertEqual((result["rows"], result["bytes"], result["sha256"]), (4, len(data), sha(data)))
        self.assertEqual(result["attribution"], "Fictional cartography group")
        for f in [credit, self.target]:
            self.assertEqual(f.stat().st_mode & 0o777, 0o600)

    def test_malformed_or_truncated_never_displaces_previous(self):
        data = row()
        self.cli(data)
        for bad in [b"", data[:-1], data + b"partial", data.replace(b"Violet", b"\xff"),
                    data + row(country="DE"), data.replace(b"44.6125", b"NaN"),
                    data.replace(b"-32.3456", b"181"), data.replace(b"\t4\n", b"\n"),
                    row(""), row(postal=""), row("x" * 81), row("x" * 2049), row("x\0y"),
                    row("x\ty"), row("x\u202ey"), data.replace(b"\t4\n", b"\t9\n")]:
            with self.subTest(size=len(bad)):
                self.cli(bad, previous=sha(data), ok=False)
                self.assertEqual(self.target.read_bytes(), data)
        self.assertEqual(len(list(self.state.iterdir())), 2)

    def test_trusted_counts_digest_country_and_source_required(self):
        for bad in [dict(rows=2), dict(rows=pack.ROWS + 1), dict(sha256="a" * 64), dict(sha256="bad"),
                    dict(country="../US"), dict(country="XX"), dict(source=""), dict(revision="  "),
                    dict(attribution=""), dict(license="first\nsecond")]:
            self.cli(row(), ok=False, **bad)
        self.cli(row() + row("Cove"), ok=False, sha256=sha(row()), rows=1)
        self.cli(b"x" * (pack.LIMIT + 1), ok=False, rows=1)
        self.assertEqual(list(self.state.iterdir()), [])

    def test_replacement_requires_current_digest_and_keeps_prior_credit(self):
        old, new = row(), row("Lake Violet")
        self.cli(old)
        self.cli(new, ok=False)
        self.cli(new, previous="0" * 64, ok=False)
        self.cli(old, previous=sha(old), revision="conflict", ok=False)
        self.assertEqual(self.target.read_bytes(), old)
        self.cli(new, previous=sha(old), revision="fixture-2")
        self.assertEqual(self.target.read_bytes(), new)
        self.assertEqual(len(list(self.state.glob("*.json"))), 2)

    def test_interruption_before_switch_and_retry(self):
        old, new = row(), row("Lake Violet")
        self.cli(old)
        record = self.cli(new, activate=False)
        record.pop("activated")
        for call in ("fsync", "replace"):
            with patch.object(pack.os, call, side_effect=OSError("stopped")):
                with self.assertRaises(OSError):
                    pack.activate(self.state, record, new, sha(old))
            self.assertEqual(self.target.read_bytes(), old)
            self.assertEqual(list(self.state.glob(".areas-*")), [])
        self.cli(new, previous=sha(old))
        self.assertEqual(self.target.read_bytes(), new)

    def test_sync_failure_after_switch_leaves_a_complete_verifiable_pair(self):
        old, new = row(), row("Lake Violet")
        self.cli(old)
        record = self.cli(new, activate=False)
        record.pop("activated")
        real_sync = os.fsync

        def stop_after_switch(fd):
            if self.target.read_bytes() == new:
                raise OSError("durability unknown")
            real_sync(fd)

        with patch.object(pack.os, "fsync", side_effect=stop_after_switch):
            with self.assertRaises(OSError):
                pack.activate(self.state, record, new, sha(old))
        self.assertEqual(self.target.read_bytes(), new)
        credit = self.state / f"areas-US-{sha(new)}.json"
        self.assertEqual(json.loads(credit.read_bytes()), record)

    def test_locked_nonprivate_and_symlink_targets_refused(self):
        import fcntl

        old, new = row(), row("Lake Violet")
        fd = os.open(self.state, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            self.cli(new, ok=False)
        finally:
            os.close(fd)
        self.state.chmod(0o755)
        self.cli(new, ok=False)
        self.state.chmod(0o700)
        other = self.root / "separate"
        other.write_bytes(old)
        self.target.symlink_to(other)
        self.cli(new, previous=sha(old), ok=False)
        self.assertTrue(self.target.is_symlink())
        self.assertEqual(other.read_bytes(), old)


if __name__ == "__main__":
    unittest.main()
