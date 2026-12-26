#!/usr/bin/env python3
"""Checks the copy of the old card, in Ubuntu, before the card may be erased.

  check_old_card.py FOLDER WORK

If the power went while the old system was running, the newest files are known
only to its journal, so the program that made the copy didn't see them. This
finishes the journal in a second copy inside WORK, looks for what is missing,
and writes that down for the program that writes the new card. It copies those
pieces before it erases anything.
"""
import datetime
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "image"))
from build import SECTOR, used_by_ext4  # noqa: E402

folder, work = Path(sys.argv[1]), Path(sys.argv[2])
listing = folder / "old-card.txt"
lines = listing.read_text().splitlines()
if lines[0] != "Life Raft card 1" or lines[-1] != "end":
    raise SystemExit("the list of the copy isn't complete")
about = dict(line.split(" ", 1) for line in lines[1:-1] if not line[0].isdigit())
chunk = int(about["chunk"])
have = {int(line.split()[0]) for line in lines[1:-1] if line[0].isdigit()}

work.mkdir(parents=True, exist_ok=True)
clone = work / "old-linux.img"
clone.unlink(missing_ok=True)
with open(folder / "old-card.img", "rb") as f, open(clone, "wb") as g:
    table = f.read(SECTOR)
    start, length = (int.from_bytes(table[446 + 16 + at:446 + 20 + at], "little") * SECTOR for at in (8, 12))
    g.truncate(length)
    for n in sorted(have):
        at, end = max(n * chunk, start), min((n + 1) * chunk, start + length)
        if at < end:
            f.seek(at)
            piece = f.read(end - at)
            if piece.strip(b"\0"):
                g.seek(at - start)
                g.write(piece)
finish = subprocess.run(["e2fsck", "-y", "-E", "journal_only", clone], capture_output=True, text=True)
with open(clone, "rb") as f:
    f.seek(1024 + 0x60)
    if finish.returncode not in (0, 1) or f.read(1)[0] & 4:
        raise SystemExit("the journal of the copy can't be finished: " + finish.stdout + finish.stderr)
    used = {n for at, more in used_by_ext4(f, 0, length) for n in range((start + at) // chunk, (start + at + more - 1) // chunk + 1)}
missing = sorted(used - have)
print(f"{len(have)} pieces copied, {len(used)} in use on the Linux part, {len(missing)} missing")
if not missing:
    look = subprocess.run(["e2fsck", "-fn", clone], capture_output=True, text=True)
    print(f"e2fsck says {look.returncode}: " + "; ".join(look.stdout.strip().splitlines()[-3:]))
    if look.returncode not in (0, 4):
        raise SystemExit("the copy can't be read")
keep = [line for line in lines[:-1] if not line.startswith(("missing ", "checked "))]
at = next(i for i, line in enumerate(keep) if line[0].isdigit())
keep[at:at] = ([f"missing {' '.join(map(str, missing))}"] if missing else []) + [f"checked {datetime.datetime.now():%Y-%m-%d %H:%M}"]
new = listing.with_suffix(".new")
new.write_text("\n".join([*keep, "end"]) + "\n")
new.replace(listing)
print(f"its Linux part is in {clone} now")
