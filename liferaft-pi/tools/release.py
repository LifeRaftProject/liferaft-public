#!/usr/bin/env python3
"""Keeps the releases of Life Raft in order. It needs nothing but Python and the program itself.

  release.py number VERSION    says whether a version number is still free
  release.py finish VERSION    turns a staged release into a finished one, if every test of it was good
  release.py check [VERSION]   looks at finished releases again: sums, signatures, source and tests

A release is made and tested in releases/staging/VERSION (see tools/dev/release.sh). When everything is good, it moves to
releases/VERSION in one step, and nothing in there changes afterwards. The numbers that were ever used are in the table of
RELEASES.md.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
CACHE = Path(os.environ.get("LIFERAFT_CACHE") or os.path.expanduser("~/.cache/liferaft"))
VERSION = re.compile(r"\d+\.\d+\.\d+(-(beta|rc)\.\d+)?")
# Every one of these has to be there and good before a release is finished.
HOST = ["format", "lint", "tests", "network", "content", "releases"]
KINDS = {"format": "Source inspection", "lint": "Source inspection", "tests": "Unit and integration tests",
         "network": "Integration tests, real firewall and name service on a pretend network", "content": "Integration tests",
         "releases": "Unit tests"}


class Wrong(Exception):
    pass


def need(good, why):
    if not good:
        raise Wrong(why)


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def used(root):
    """The versions in the table, and those that have a folder or an update file."""
    found = {m[1]: "RELEASES.md" for m in re.finditer(r"^\| (\S+) \|", (root / "RELEASES.md").read_text("utf-8"), re.M)
             if VERSION.fullmatch(m[1])}
    for path in (root / "releases").glob("*/manifest.json"):
        found.setdefault(path.parent.name, str(path.parent))
    for path in (root / "updates").rglob("life-raft-*.liferaft"):
        found.setdefault(path.stem.removeprefix("life-raft-"), str(path))
    return found


def order(version):
    """So that beta.10 comes after beta.9, and a finished version after its betas."""
    numbers, _, rest = version.partition("-")
    word, _, count = rest.partition(".")
    return [int(n) for n in numbers.split(".")], {"beta": 0, "rc": 1, "": 2}[word], int(count or 0)


def number(root, version):
    need(VERSION.fullmatch(version), f"{version} isn't a version number like 2.0.0 or 2.0.0-beta.4")
    known = used(root)
    need(version not in known, f"{version} was used already ({known.get(version)}). Give the new version a number of its own in Cargo.toml.")
    newest = max(known, key=order, default="0.0.0")
    need(order(version) > order(newest), f"{version} would come before {newest}, which exists already.")


def from_source(archive, name):
    with tarfile.open(archive) as tar:
        for member in tar:
            if member.name.removeprefix("./") == name:
                return tar.extractfile(member).read().decode("utf-8")
    raise Wrong(f"{name} isn't in {archive}")


def changes(text, version):
    """The points of one version, the way the program reads them (crates/app/src/web.rs)."""
    for part in text.split("\n## "):
        if part.splitlines()[0].strip() == version:
            return [" ".join(point.split()) for point in part.split("\n- ")[1:]]
    return []


def pi_tests(source):
    """All tests in a pretend Pi that the source has. "upgrade" also runs on the system of the card that is in use."""
    names = re.findall(r'^    "([a-z]+)": \([a-z]+, \d, \[', source, re.M)
    need(len(names) > 10, "the list of tests in image/test/try_image.py looks different now")
    return [f"pi-{name}" for name in names] + ["pi-upgrade-real"]


def counted(text):
    """How many single checks were good and how many weren't, as far as the program that ran them says so."""
    # A test in a pretend Pi may have to begin again, because of a crash of the pretend USB cable.
    text = text.split("Once more from the beginning")[-1]
    cargo = re.findall(r"^test result: \S+ (\d+) passed; (\d+) failed", text, re.M)
    if cargo:
        return sum(int(p) for p, _ in cargo), sum(int(f) for _, f in cargo)
    good = len(re.findall(r"^PASS  |^\S+ +\d+ s  ok  ", text, re.M))
    bad = len(re.findall(r"^FAIL  |^\S+ +\d+ s  BAD ", text, re.M))
    return (good, bad) if good or bad else (None, None)


def tests(stage, source):
    """The last result of every test, and how often it was tried."""
    lines = [line.split("\t") for line in (stage / "evidence/results.tsv").read_text("utf-8").splitlines()]
    broken = [n for n, line in enumerate(lines, 1) if len(line) != 6]
    need(not broken, f"evidence/results.tsv is damaged at line {', '.join(map(str, broken))}")
    found = {}
    for name, status, began, ended, of, last in lines:
        need(source.startswith(of) and of, f"the test {name} was for another source ({of})")
        log = stage / f"evidence/{name}.log"
        passed, failed = counted(log.read_text("utf-8", "replace"))
        before = found.get(name, {}).get("earlier_tries", []) + ([found[name]["exit_status"]] if name in found else [])
        kind = KINDS.get(name, "Simulated hardware (a pretend Raspberry Pi 4 in QEMU)")
        found[name] = {"name": name, "kind": kind, "exit_status": int(status), "passed": passed, "failed": failed, "began": began,
                       "ended": ended, "earlier_tries": before, "last_line": last, "log": f"evidence/{name}.log", "log_sha256": sha256(log)}
    return found


def ask(tool, *words):
    done = subprocess.run([str(tool), *map(str, words)], capture_output=True, text=True)
    need(done.returncode == 0, f"{words[0]}: {(done.stderr or done.stdout).strip()}")
    return done.stdout


def look(folder, version, tool, root):
    """Everything that has to fit together in a release, finished or not. Returns what goes into the manifest."""
    archive, update = folder / "source.tgz", folder / f"life-raft-{version}.liferaft"
    source = sha256(archive)
    built = json.loads((folder / "built.json").read_text("utf-8"))
    need(built["source_sha256"] == source, "the program was built from another source than the one in source.tgz")
    written = re.search(r'^\[workspace\.package\][^\[]*?^version = "(.*?)"', from_source(archive, "Cargo.toml"), re.M | re.S)
    need(written and written[1] == version, f"the source says that it is {written and written[1]}, not {version}")
    points = changes(from_source(archive, "CHANGES.md"), version)
    need(points, f"CHANGES.md says nothing about {version}")
    said = json.loads(ask(tool, "check-update", "--file", update, "--key", root / "keys/updates.key"))
    need(said["version"] == version, f"the update says that it is {said['version']}")
    need(said["news"].split("\n") == points, "the update doesn't say what CHANGES.md says")
    need(said["base"] == built["card_system"], "the update is for another card system than the one it was built for")
    found = tests(folder, source)
    wanted = HOST + pi_tests(from_source(archive, "image/test/try_image.py"))
    missing = [name for name in wanted if name not in found]
    need(not missing, "these tests haven't run: " + ", ".join(missing))
    bad = [name for name, t in found.items() if t["exit_status"] != 0 or t["failed"]]
    need(not bad, "these tests weren't good: " + ", ".join(bad))
    with open(update, "rb") as f:
        f.readline()
        signature = f.readline().decode().strip()
    return {
        "what": "Life Raft release 1",
        "product": "Life Raft (Raspberry Pi)",
        "version": version,
        "channel": {"beta": "beta", "rc": "candidate", "": "stable"}[version.partition("-")[2].partition(".")[0]],
        "supported_hardware": ["Raspberry Pi 4 Model B"],
        "fits_on_card_system": said["base"],
        "minimum_prior_version": built["minimum_prior_version"],
        "built": built["built"],
        "content_version": built["content_version"],
        "source": {"file": archive.name, "sha256": source},
        "program": built["program"],
        "update": {"file": update.name, "bytes": update.stat().st_size, "sha256": sha256(update), "layer_sha256": said["sha256"],
                   "signature_ed25519": signature, "public_key": (root / "keys/updates.key").read_text().strip()},
        "changes": points,
        "tests": [found[name] for name in wanted] + [t for name, t in found.items() if name not in wanted],
        "tested_on_real_hardware": "Nothing in this list. FIRST TEST ON THE PI.md in the source says what to try on the real Pi.",
    }


def notes(manifest):
    """What somebody has to know who puts this version on a hub, or takes it off again."""
    version, file = manifest["version"], manifest["update"]["file"]
    tests = manifest["tests"]
    new = "".join(f"- {point}\n" for point in manifest["changes"])
    return f"""# Life Raft {version} for the Raspberry Pi

It fits a {manifest["supported_hardware"][0]} whose card has the system {manifest["fits_on_card_system"]} and which runs
{manifest["minimum_prior_version"]} or a later version.

## What is new

{new}
## Put it on the hub

1. Join the private Wi-Fi, open the dashboard and go to its Hub page.
2. Under "Save a backup", save one to your phone or computer.
3. Under "Install signed offline update", choose `{file}`. The hub takes it only if its
   signature is right, and says so.
4. Restart the hub on the same page. It is back after two minutes or so.
5. The Hub page then says "What is new in {version}".

The file is {manifest["update"]["bytes"]} bytes long, and its SHA-256 is
`{manifest["update"]["sha256"]}`.

## Go back

If this version doesn't run well in its first two minutes, or doesn't start twice, the hub goes back to the version before
by itself, and the Hub page says that. Settings, notices, supplies, the vault and the library stay.

To go back later, install the file of the older version the same way. The button "Revert to base software" on the Hub page
leads to the first system on the card, whichever versions came after it. An older version doesn't know what is new here, so
have a look at new settings when you come back to this one.

## How it was tested

{len(tests)} tests, all good at the end, with {sum(t["passed"] or 0 for t in tests)} single checks that were counted. {sum(1 for t in tests if t["earlier_tries"])} of the tests had
been tried before on the same source, and `manifest.json` has how those tries ended. All of it ran on a computer, most of it
in a pretend Raspberry Pi 4. What only the real one can show is in "FIRST TEST ON THE PI.md" in `source.tgz`.
"""


def files(folder):
    return sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file())


def finish(root, version, tool):
    number(root, version)
    stage, done = root / "releases/staging" / version, root / "releases" / version
    need(stage.is_dir(), f"there is no {stage}")
    manifest = look(stage, version, tool, root)
    (stage / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n", "utf-8", newline="\n")
    ask(tool, "sign-release", "--file", stage / "manifest.json", "--key", root / "keys/updates.private")
    (stage / "NOTES.md").write_text(notes(manifest), "utf-8", newline="\n")
    (stage / "SHA256SUMS").unlink(missing_ok=True)
    sums = "".join(f"{sha256(stage / name)}  {name}\n" for name in files(stage))
    (stage / "SHA256SUMS").write_text(sums, "utf-8", newline="\n")
    os.sync()
    stage.rename(done)
    check(root, version, tool)
    # Only the newest update lies where somebody looks for it.
    updates = root / "updates"
    (updates / "older").mkdir(parents=True, exist_ok=True)
    for old in updates.glob("*.liferaft"):
        old.rename(updates / "older" / old.name)
    shutil.copyfile(done / manifest["update"]["file"], updates / manifest["update"]["file"])
    row = (f"| {version} | Ready to install, and on no Pi yet. The file is in `updates` | {manifest['built'][:10]} "
           f"| source {manifest['source']['sha256'][:12]}, for the card system {manifest['fits_on_card_system']} |\n")
    table = (root / "RELEASES.md").read_text("utf-8")
    end = max(m.end() for m in re.finditer(r"^\| .*\|\n", table, re.M))
    (root / "RELEASES.md").write_text(table[:end] + row + table[end:], "utf-8", newline="\n")
    print(f"{version} is finished: {updates / manifest['update']['file']}")


def check(root, version, tool):
    folder = root / "releases" / version
    need((folder / "manifest.json").is_file(), f"{version} isn't a finished release")
    sums = dict(reversed(line.split("  ", 1)) for line in (folder / "SHA256SUMS").read_text("utf-8").splitlines())
    there = [name for name in files(folder) if name != "SHA256SUMS"]
    need(there == sorted(sums), f"other files than when it was made: {sorted(set(there) ^ set(sums))}")
    wrong = [name for name in there if sha256(folder / name) != sums[name]]
    need(not wrong, f"these files have changed: {wrong}")
    ask(tool, "check-release", "--file", folder / "manifest.json", "--key", root / "keys/updates.key")
    need(json.loads((folder / "manifest.json").read_text("utf-8")) == look(folder, version, tool, root), "the manifest doesn't fit to the files")
    print(f"{version}: {len(there)} files as they were made, signed, and the update, its source and its tests belong together")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("what", choices=["number", "finish", "check"])
    p.add_argument("version", nargs="?")
    p.add_argument("--root", type=Path, default=HERE)
    p.add_argument("--tool", type=Path, default=CACHE / "target/debug/liferaft", help="the program for this computer")
    a = p.parse_args()
    try:
        if a.what == "check":
            versions = [a.version] if a.version else sorted((m.parent.name for m in (a.root / "releases").glob("*/manifest.json")), key=order)
            need(versions, "there is no finished release")
            for version in versions:
                check(a.root, version, a.tool)
        else:
            need(a.version, "which version?")
            {"number": lambda: number(a.root, a.version), "finish": lambda: finish(a.root, a.version, a.tool)}[a.what]()
    except (Wrong, OSError, KeyError, ValueError) as why:
        print(f"{a.version or 'releases'}: {why}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
