#!/usr/bin/env python3
"""Tries tools/release.py with a made-up project, a made-up key and an update that holds nothing.

It needs the program for this computer: cargo build -p liferaft"""
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import release  # noqa: E402

TARGET = os.environ.get("CARGO_TARGET_DIR") or str(release.CACHE / "target")
TOOL = Path(TARGET) / "debug/liferaft"
TABLE = "# Versions\n\n| Version | State | Made | From |\n|---|---|---|---|\n| 2.0.0-beta.1 | Installed | 2026-12-24 | here |\n| 2.0.0-beta.3 | Never built | | |\n\nMore words.\n"
TESTS = "TESTS = {\n" + "".join(f'    "{name}": ({name}, 1, ["ownerphone"]),\n' for name in "abcdefghijkl") + "}\n"


class Releases(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        (self.root / "RELEASES.md").write_text(TABLE)
        (self.root / "updates").mkdir()
        (self.root / "updates/life-raft-2.0.0-beta.2.liferaft").write_text("the one before")
        self.run_tool("new-key", "--out", self.root / "keys")

    def run_tool(self, *words):
        subprocess.run([str(TOOL), *map(str, words)], check=True, capture_output=True)

    def stage(self, version="2.0.0-beta.4", says=None, tests=None):
        """A release with everything in place."""
        stage = self.root / "releases/staging" / version
        (stage / "evidence").mkdir(parents=True)
        files = {"Cargo.toml": f'[workspace.package]\nedition = "2024"\nversion = "{says or version}"\n',
                 "CHANGES.md": f"# Changes\n\n## {version}\n\n- One thing\n  is new.\n- And another.\n\n## 2.0.0-beta.1\n\n- Old.\n",
                 "image/test/try_image.py": TESTS}
        with tarfile.open(stage / "source.tgz", "w:gz") as tar:
            for name, text in files.items():
                entry = tarfile.TarInfo(name)
                entry.size = len(text)
                tar.addfile(entry, io.BytesIO(text.encode()))
        source = release.sha256(stage / "source.tgz")
        (self.root / "layer").write_bytes(b"hsqs, and what is in it")
        self.run_tool("pack-update", "--layer", self.root / "layer", "--version", version, "--base", "20261224.1737", "--key", self.root / "keys/updates.private",
                      "--news", "One thing is new.\nAnd another.", "--out", stage / f"life-raft-{version}.liferaft")
        (stage / "built.json").write_text(json.dumps({"source_sha256": source, "built": "2026-12-24T19:00:00-05:00", "card_system": "20261224.1737",
                                                      "minimum_prior_version": "2.0.0-beta.1", "content_version": "2026-12-23-00000000", "program": {}}))
        lines = []
        for name in tests if tests is not None else release.HOST + [f"pi-{n}" for n in "abcdefghijkl"] + ["pi-upgrade-real"]:
            (stage / f"evidence/{name}.log").write_text("a            3 s  ok   it starts\na            4 s  ok   it ends\na            5 s  all good\n")
            lines.append(f"{name}\t0\t2026-12-24 19:00:00 -0500\t2026-12-24 19:01:00 -0500\t{source}\tall good\n")
        (stage / "evidence/results.tsv").write_text("".join(lines))
        return stage

    def ask(self, *words):
        """What release.py says and how it ends."""
        said = io.StringIO()
        before, sys.argv = sys.argv, ["release.py", *words, "--root", str(self.root), "--tool", str(TOOL)]
        try:
            with redirect_stdout(said), redirect_stderr(said):
                status = release.main()
        finally:
            sys.argv = before
        return status, said.getvalue()

    def refused(self, why, *words):
        status, said = self.ask(*words)
        self.assertEqual(status, 1, said)
        self.assertIn(why, said)
        self.assertFalse((self.root / "releases/2.0.0-beta.4/manifest.json").exists())
        self.assertEqual((self.root / "RELEASES.md").read_text(), TABLE)
        self.assertTrue((self.root / "updates/life-raft-2.0.0-beta.2.liferaft").exists())

    def test_no_number_is_used_twice(self):
        self.assertEqual(self.ask("number", "2.0.0-beta.4"), (0, ""))
        self.assertEqual(self.ask("number", "2.0.0-beta.10")[0], 0)
        self.assertEqual(self.ask("number", "2.0.0")[0], 0)
        for version, why in [("2.0.0-beta.1", "used already"), ("2.0.0-beta.3", "used already"), ("2.0.0-beta.2", "used already"),
                             ("1.9.0", "would come before"), ("2.0.0-beta.4; rm", "isn't a version number"), ("beta", "isn't a version number")]:
            self.refused(why, "number", version)
        order = ["2.0.0-beta.2", "2.0.0-beta.10", "2.0.0-rc.1", "2.0.0", "2.0.1-beta.1", "2.0.1", "2.10.0"]
        self.assertEqual(sorted(reversed(order), key=release.order), order)

    def test_a_release_is_finished_and_can_be_checked(self):
        self.stage()
        status, said = self.ask("finish", "2.0.0-beta.4")
        self.assertEqual(status, 0, said)
        done = self.root / "releases/2.0.0-beta.4"
        manifest = json.loads((done / "manifest.json").read_text())
        for field in ["product", "version", "supported_hardware", "source", "built", "content_version", "minimum_prior_version", "update", "changes", "tests", "channel"]:
            self.assertTrue(manifest[field], field)
        self.assertEqual((manifest["channel"], manifest["tests"][0]["passed"], manifest["tests"][0]["failed"]), ("beta", 2, 0))
        self.assertEqual(manifest["changes"], ["One thing is new.", "And another."])
        notes = (done / "NOTES.md").read_text()
        for words in ["# Life Raft 2.0.0-beta.4", "- One thing is new.\n- And another.\n", "choose `life-raft-2.0.0-beta.4.liferaft`", manifest["update"]["sha256"],
                      "## Go back", "19 tests, all good at the end, with 38 single checks"]:
            self.assertIn(words, notes)
        self.assertIn("  NOTES.md\n", (done / "SHA256SUMS").read_text())
        self.assertFalse((self.root / "releases/staging/2.0.0-beta.4").exists())
        # The new update is the only one that lies on top.
        self.assertEqual([p.name for p in (self.root / "updates").glob("*.liferaft")], ["life-raft-2.0.0-beta.4.liferaft"])
        self.assertEqual((self.root / "updates/older/life-raft-2.0.0-beta.2.liferaft").read_text(), "the one before")
        table = (self.root / "RELEASES.md").read_text()
        self.assertIn("| 2.0.0-beta.3 | Never built | | |\n| 2.0.0-beta.4 | Ready to install", table)
        self.assertTrue(table.endswith("\nMore words.\n"))
        self.assertIn("used already", self.ask("finish", "2.0.0-beta.4")[1])
        self.assertEqual(self.ask("check")[0], 0)

        # Nothing in there may change afterwards.
        for name, change in [("evidence/tests.log", b"x"), ("life-raft-2.0.0-beta.4.liferaft", b"x"), ("source.tgz", b"x"), ("manifest.json", b"\n")]:
            before = (done / name).read_bytes()
            (done / name).write_bytes(before + change)
            self.assertIn("have changed", self.ask("check")[1], name)
            (done / name).write_bytes(before)
        (done / "more.txt").write_text("x")
        self.assertIn("other files", self.ask("check")[1])
        (done / "more.txt").unlink()
        # Not even together with the sums, because of the signature.
        text = (done / "manifest.json").read_text()
        (done / "manifest.json").write_text(text.replace('"exit_status": 0', '"exit_status":  0', 1))
        sums = (done / "SHA256SUMS").read_text().splitlines()
        sums = [f"{release.sha256(done / 'manifest.json')}  manifest.json" if s.endswith("  manifest.json") else s for s in sums]
        (done / "SHA256SUMS").write_text("\n".join(sums) + "\n")
        self.assertIn("somebody else has signed it", self.ask("check")[1])
        (done / "manifest.json").write_text(text)

    def test_no_release_without_good_tests(self):
        stage = self.stage(tests=release.HOST)
        self.refused("haven't run: pi-a, pi-b", "finish", "2.0.0-beta.4")
        results = stage / "evidence/results.tsv"
        for name in [f"pi-{n}" for n in "abcdefghijkl"] + ["pi-upgrade-real"]:
            (stage / f"evidence/{name}.log").write_text("a            3 s  ok   it starts\n")
            with results.open("a") as f:
                f.write(f"{name}\t0\t-\t-\t{release.sha256(stage / 'source.tgz')}\tgood\n")
        good = results.read_text()
        results.write_text(good.replace("pi-c\t0", "pi-c\t1"))
        self.refused("weren't good: pi-c", "finish", "2.0.0-beta.4")
        # A good end doesn't help if a single check was bad.
        results.write_text(good)
        (stage / "evidence/pi-d.log").write_text("d            3 s  BAD  it starts\n")
        self.refused("weren't good: pi-d", "finish", "2.0.0-beta.4")
        (stage / "evidence/pi-d.log").write_text("d            3 s  ok   it starts\n")
        results.write_text(good.replace(release.sha256(stage / "source.tgz"), "live", 1))
        self.refused("was for another source", "finish", "2.0.0-beta.4")
        # Lines that ran into each other don't count as anything.
        results.write_text(good.replace("\n", "", 1))
        self.refused("damaged at line 1", "finish", "2.0.0-beta.4")
        # The last result counts, and the one before stays in the record.
        results.write_text(good.replace("pi-c\t0", "pi-c\t1") + "".join(line + "\n" for line in good.splitlines() if line.startswith("pi-c\t")))
        self.assertEqual(self.ask("finish", "2.0.0-beta.4")[0], 0)
        manifest = json.loads((self.root / "releases/2.0.0-beta.4/manifest.json").read_text())
        self.assertEqual([t["earlier_tries"] for t in manifest["tests"] if t["name"] == "pi-c"], [[1]])

    def test_everything_has_to_belong_together(self):
        stage = self.stage(says="2.0.0-beta.5")
        self.refused("the source says that it is 2.0.0-beta.5", "finish", "2.0.0-beta.4")
        built = json.loads((stage / "built.json").read_text())
        (stage / "built.json").write_text(json.dumps({**built, "source_sha256": "0" * 64}))
        self.refused("built from another source", "finish", "2.0.0-beta.4")

    def test_the_update_has_to_be_ours_and_for_this_card(self):
        stage = self.stage()
        update, keys = stage / "life-raft-2.0.0-beta.4.liferaft", self.root / "keys"
        whole = update.read_bytes()
        update.write_bytes(whole[:-1] + b"?")
        self.refused("this update is damaged", "finish", "2.0.0-beta.4")
        update.write_bytes(whole)
        built = json.loads((stage / "built.json").read_text())
        (stage / "built.json").write_text(json.dumps({**built, "card_system": "20270101.0000"}))
        self.refused("another card system", "finish", "2.0.0-beta.4")
        (stage / "built.json").write_text(json.dumps(built))
        self.run_tool("new-key", "--out", self.root / "others")
        (keys / "updates.key").write_text((self.root / "others/updates.key").read_text())
        self.refused("a hub would refuse this: Signature", "finish", "2.0.0-beta.4")


if __name__ == "__main__":
    unittest.main()
