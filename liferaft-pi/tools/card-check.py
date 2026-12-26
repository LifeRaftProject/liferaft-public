#!/usr/bin/env python3
"""Takes a finished card image apart and looks for anything that is not for other people. As root.

    tools/card-check.py CARD.img [EDITION.toml|- [PRIVATE_WORDS]]

Without an edition, only the folders of this computer and the private words are looked for. Every file on all three parts is read for the names in PRIVATE_WORDS, a file with one word on each line, and for folders of the
computer that made the card. What Life Raft itself brings is also read for the local words of the edition. Documents, archives
and other people's programs may name any town. Compressed files aren't unpacked. The words themselves are never printed.
"""
import json
import re
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

PLACES = re.compile(rb"/home/(?!raft\b)[a-z][a-z0-9_-]+/|/mnt/[a-z]/|[A-Za-z]:\\+Users\\+", re.I)
MAKER = re.compile(rb"Created by Robel|Creado por Robel")


def looked_for(words):
    """A word counts only on its own, so that a short one doesn't turn up inside others."""
    return re.compile(rb"(?<![\w])(?:" + b"|".join(re.escape(w.encode()) for w in words) + rb")(?![\w])", re.I) if words else None


def ours(part, name):
    return part == "boot" or part == "data" and not name.startswith(("library/", "system/firmware", "firmware/")) \
        or part == "system" and (name == "usr/bin/liferaft" or name.startswith(("usr/lib/liferaft/", "etc/", "home/", "var/")))


def pieces(path, size=8 << 20, over=256):
    """The file in parts that overlap a little, so that no word is cut in two."""
    with open(path, "rb") as f:
        tail = b""
        while piece := f.read(size):
            yield tail + piece
            tail = piece[-over:]


def look(root, part, private, local, found):
    count = 0
    for path in root.rglob("*"):
        name = path.relative_to(root).as_posix()
        if path.is_symlink() or not path.is_file():
            continue
        count += 1
        mine = ours(part, name)
        for piece in pieces(path):
            clean = MAKER.sub(b"", piece)
            if name == "usr/lib/liferaft/kiwix-serve":
                clean = clean.replace(b"/home/runner/", b"")  # where the Kiwix project builds it
            for what, words in (("a private word", private), ("a folder of the computer that made it", PLACES if mine else None),
                                ("a local word", local[name == "usr/bin/liferaft"] if mine else None)):
                if words and words.search(clean):
                    found.add((part, name, what))
        if private and private.search(name.encode()):
            found.add((part, name, "a private word in its name"))
    return count


def main():
    image, edition = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "-"
    never = tomllib.loads(Path(edition).read_text(encoding="utf8"))["never"] if edition != "-" else {"words": [], "in_the_program": []}
    local = looked_for(never["words"]), looked_for([w for w in never["words"] if w not in never["in_the_program"]])
    words = [w.strip() for w in Path(sys.argv[3]).read_text(encoding="utf8").splitlines() if w.strip()] if len(sys.argv) > 3 else []
    table = json.loads(subprocess.run(["sfdisk", "--json", image], check=True, capture_output=True).stdout)["partitiontable"]
    if len(table["partitions"]) != 3:
        sys.exit("This isn't a card of Life Raft.")
    found, count = set(), 0
    for part, about, kind in zip(("boot", "system", "data"), table["partitions"], ("vfat", "squashfs", "ext4")):
        with tempfile.TemporaryDirectory() as at:
            where = f"loop,ro,offset={about['start'] * 512},sizelimit={about['size'] * 512}" + (",noload" if kind == "ext4" else "")
            # Not every kernel knows how the system part is packed, so that one is unpacked.
            if kind == "squashfs":
                subprocess.run(["unsquashfs", "-q", "-n", "-o", str(about["start"] * 512), "-d", f"{at}/all", image], check=True, stdout=subprocess.DEVNULL)
            else:
                subprocess.run(["mount", "-t", kind, "-o", where, image, at], check=True)
            try:
                root = Path(at, "all") if kind == "squashfs" else Path(at)
                count += look(root, part, looked_for(words), local, found)
                if part == "data":
                    if any((root / n).exists() for n in ("state/vault.kdbx", "state/notebook", "library/own")) or any((root / "share").iterdir()):
                        found.add((part, "state", "something that an owner has saved"))
            finally:
                if kind != "squashfs":
                    subprocess.run(["umount", at], check=True)
    for part, name, what in sorted(found):
        print(f"  {part}: {name}: {what}")
    if found:
        sys.exit(f"Not for others: {len(found)} places. The card is not finished.")
    print(f"{count} files read, {len(words)} private words, nothing found")


if __name__ == "__main__":
    main()
