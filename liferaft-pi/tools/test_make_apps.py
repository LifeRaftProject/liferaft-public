import contextlib
import hashlib
import io
import os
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
        facts = {"sha256": hashlib.sha256(b"fixture").hexdigest(), "package": "example.test", "version": version, "code": 1}
        with patch.object(make_apps, "HERE", root), patch.object(make_apps, "look", return_value=(facts, {"fixture"})):
            make_apps.main(source, root / "out")

    def test_unsupported_version_preserves_previous_output(self):
        for version in ("latest", "1.0+build", "１.0", "1.é", " ", None):
            with self.subTest(version=version), tempfile.TemporaryDirectory() as folder:
                root = Path(folder).resolve()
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
            root = Path(folder).resolve()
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
                root = Path(folder).resolve()
                self.prepare(root, version, name)
                previous = root / "out" / f"{prefix}{version}.apk"
                self.assertEqual(previous.read_bytes(), b"fixture")
                previous.write_bytes(b"previous")
                with self.assertRaisesRegex(ValueError, "sample.apk.*200"):
                    self.prepare(root, version + "1", name)
                self.assertEqual(list(previous.parent.iterdir()), [previous])
                self.assertEqual(previous.read_bytes(), b"previous")


class AppOutputTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.source = self.root / "source"
        self.source.mkdir()
        self.out = self.root / "fresh"
        self.previous = self.root / "previous"
        self.previous.mkdir()
        (self.previous / "One-1.apk").write_bytes(b"previous")
        (self.root / "apps.toml").write_text("".join(
            f'[[app]]\nname="{name}"\npackage="{name}"\ncertificate="fixture"\n'
            for name in ("One", "Two")), encoding="utf-8")
        for name in ("One", "Two"):
            (self.source / f"{name}.apk").write_bytes(name.encode())
        self.log = io.StringIO()

    def run_tool(self):
        def look(path):
            return ({"package": path.stem, "version": "2", "code": 2,
                     "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}, {"fixture"})
        with patch.object(make_apps, "HERE", self.root), patch.object(make_apps, "look", look), \
                contextlib.redirect_stdout(self.log):
            make_apps.main(self.source, self.out)

    def tearDown(self):
        self.assertEqual((self.previous / "One-1.apk").read_bytes(), b"previous")
        self.assertFalse(list(self.root.glob(".apps-*")))

    def test_interrupted_second_copy(self):
        def copy(source, target):
            target.write(source.read(1))
            if source.name.endswith("Two.apk"):
                raise KeyboardInterrupt
            target.write(source.read())
        with patch.object(make_apps.shutil, "copyfileobj", copy), self.assertRaises(KeyboardInterrupt):
            self.run_tool()
        self.assertFalse(self.out.exists())
        self.assertNotIn("is ready", self.log.getvalue())

    def test_same_length_changed_copy(self):
        def wrong(source, target):
            target.write(b"x" * len(source.read()))
        with patch.object(make_apps.shutil, "copyfileobj", wrong), self.assertRaisesRegex(ValueError, "differs"):
            self.run_tool()
        self.assertFalse(self.out.exists())

    def test_short_copy(self):
        with patch.object(make_apps.shutil, "copyfileobj", return_value=None), self.assertRaises(ValueError):
            self.run_tool()
        self.assertFalse(self.out.exists())

    def test_sync_or_rename_error(self):
        for obj, name in [(make_apps.os, "fsync"), (make_apps, "sync_directory"), (Path, "rename")]:
            with self.subTest(name=name), patch.object(obj, name, side_effect=OSError), self.assertRaises(OSError):
                self.run_tool()
            self.assertFalse(self.out.exists())
            self.assertNotIn("is ready", self.log.getvalue())

    def test_parent_sync_failure_keeps_complete_output(self):
        with patch.object(make_apps, "sync_directory", side_effect=[None, OSError()]), \
                self.assertRaisesRegex(OSError, "durability is uncertain"):
            self.run_tool()
        for name in ("One", "Two"):
            self.assertEqual((self.out / f"{name}-2.apk").read_bytes(), name.encode())
        self.assertNotIn("is ready", self.log.getvalue())

    def test_existing_and_nested_destinations(self):
        for self.out in (self.previous, self.source / "nested"):
            with self.assertRaises(ValueError):
                self.run_tool()

    @unittest.skipUnless(os.name == "posix", "POSIX directory permissions")
    def test_link_and_shared_destination(self):
        alias = self.root / "alias"
        alias.symlink_to(self.previous, target_is_directory=True)
        for self.out in (alias, alias / "nested"):
            with self.assertRaises(ValueError):
                self.run_tool()
        self.assertFalse((self.previous / "nested").exists())
        self.root.chmod(0o777)
        self.out = self.root / "fresh"
        with self.assertRaises(ValueError):
            self.run_tool()
