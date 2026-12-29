"""Run the documented map setup script in a temporary project with stand-in tools."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class Places(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        dev = self.root / "tools/dev"
        dev.mkdir(parents=True)
        for name in ("places.sh", "env.sh"):
            shutil.copy(Path(__file__).parent / "dev" / name, dev)
        (dev / "settings.sh").write_text("")
        self.maps = self.root / "library/maps"
        self.maps.mkdir(parents=True)
        self.out = self.root / "build/text"
        self.out.mkdir(parents=True)
        (self.out / "map-old.txt").write_text("old\tmap\tobsolete\n")
        self.tool(".cargo/bin/cargo", "exit \"${BUILD_STATUS:-0}\"")
        self.tool("target/release/liferaft", """
echo called > ran
[ "$*" = "new-places --maps library/maps --out build/text" ] || exit 45
[ "${INDEX_STATUS:-0}" = 0 ] || exit "$INDEX_STATUS"
echo "1 streets and places in build/text/map-town.txt"
""")

    def tool(self, name, body):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\n" + body + "\n")
        path.chmod(0o700)

    def invoke(self, **status):
        env = dict(HOME=str(self.root), CARGO_TARGET_DIR=str(self.root / "target"), PATH=os.defpath, **status)
        return subprocess.run(["bash", "tools/dev/places.sh"], cwd=self.root, env=env, capture_output=True, text=True)

    def test_no_archive(self):
        (self.maps / "town.pmtiles").mkdir()
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("library/maps", result.stderr)
        self.assertFalse((self.root / "ran").exists())

    def test_build_failure_stops_before_old_binary(self):
        (self.maps / "town.pmtiles").touch()
        result = self.invoke(BUILD_STATUS="31")
        self.assertEqual(result.returncode, 31)
        self.assertFalse((self.root / "ran").exists())

    def test_index_failure_is_reported(self):
        (self.maps / "town.pmtiles").touch()
        result = self.invoke(INDEX_STATUS="32")
        self.assertEqual(result.returncode, 32)
        self.assertNotIn("obsolete", result.stdout)

    def test_current_results_only(self):
        (self.maps / "town.pmtiles").touch()
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("map-town.txt", result.stdout)
        self.assertNotIn("obsolete", result.stdout)
        self.assertTrue((self.out / "map-old.txt").exists())


if __name__ == "__main__":
    unittest.main()
