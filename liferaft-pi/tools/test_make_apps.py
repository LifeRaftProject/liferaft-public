import contextlib
import io
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

import make_apps


class AppVersionTest(unittest.TestCase):
    def prepare(self, root, version, name="Example"):
        (root / "apps.toml").write_text(
            f'[[app]]\nname="{name}"\npackage="example.test"\ncertificate="fixture"\n',
            encoding="utf-8",
        )
        source = root / "source"
        source.mkdir(exist_ok=True)
        (source / "sample.apk").write_bytes(b"fixture")
        facts = {"package": "example.test", "version": version, "code": 1}
        with patch.object(make_apps, "HERE", root), patch.object(make_apps, "look", return_value=(facts, {"fixture"})):
            make_apps.main(source, root / "out")

    def test_unsupported_version_preserves_previous_output(self):
        for version in ("latest", "1.0+build", "１.0", "1.é", " ", None):
            with self.subTest(version=version), tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                old = root / "out" / "Example-1.apk"
                old.parent.mkdir()
                old.write_bytes(b"previous")
                with contextlib.redirect_stdout(io.StringIO()) as log:
                    with self.assertRaisesRegex(ValueError, "sample.apk.*version"):
                        self.prepare(root, version)
                self.assertNotIn("is ready", log.getvalue())
                self.assertEqual(list(old.parent.iterdir()), [old])
                self.assertEqual(old.read_bytes(), b"previous")

    def test_catalog_version_keeps_first_word(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            self.prepare(root, "2.10.0-rc1 (42)")
            self.assertEqual((root / "out" / "Example-2.10.0-rc1.apk").read_bytes(), b"fixture")

    def test_catalog_prefixes_and_filename_limit(self):
        def apps(path):
            return tomllib.loads(path.read_text("utf-8"))["app"]

        prefixes = [a["match"] for a in apps(make_apps.HERE.parent / "content" / "apps.toml")]
        for app in apps(make_apps.HERE / "apps.toml"):
            name = app["name"]
            prefix = name + "-"
            self.assertIn(prefix, prefixes)
            version = "1" * (200 - len((prefix + ".apk").encode()))
            with self.subTest(name=name), tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                self.prepare(root, version, name)
                previous = root / "out" / f"{prefix}{version}.apk"
                self.assertEqual(previous.read_bytes(), b"fixture")
                previous.write_bytes(b"previous")
                with self.assertRaisesRegex(ValueError, "sample.apk.*200"):
                    self.prepare(root, version + "1", name)
                self.assertEqual(list(previous.parent.iterdir()), [previous])
                self.assertEqual(previous.read_bytes(), b"previous")
