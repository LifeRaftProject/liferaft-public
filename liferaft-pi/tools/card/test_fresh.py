"""Tries "card.ps1 fresh" on Windows with files that stand in for cards. Needs nothing but Python: python tools/card/test_fresh.py"""
import hashlib
import subprocess
import tempfile
from pathlib import Path

CHUNK = 4 << 20
here = Path(__file__).resolve().parent
failed = 0


def check(what, good, more=""):
    global failed
    failed += not good
    print(("ok   " if good else "BAD  ") + what + ("" if good else f"\n{more}"))


def fresh(folder, card, word="ERASE"):
    r = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", here / "card.ps1", "fresh", "-Folder", folder, "-Pretend", card],
                       input=word + "\n", capture_output=True, text=True, timeout=100)
    return r.returncode, r.stdout


with tempfile.TemporaryDirectory(prefix="life raft card ") as at:
    at = Path(at)
    folder = at / "Pi card for Ana"
    folder.mkdir()
    pieces = {0: b"\x01" * 440 + bytes.fromhex("78563412") + bytes(66) + b"\x55\xaa" + bytes(CHUNK - 512), 1: b"b" * CHUNK, 5: b"c" * CHUNK}
    lines = ["Life Raft card 1", f"size {8 * CHUNK}", "signature 12345678", f"chunk {CHUNK}"] + [f"{n} {hashlib.sha256(p).hexdigest()}" for n, p in pieces.items()] + ["end"]
    (folder / "new-card.txt").write_text("\n".join(lines) + "\n", newline="\n")
    (folder / "new-card.data").write_bytes(b"".join(pieces.values()))
    old = b"old things" * (10 * CHUNK // 10) + bytes(10 * CHUNK % 10)
    card = at / "card.bin"

    card.write_bytes(old)
    code, said = fresh(folder, card, "no")
    check("without the word nothing changes", code == 1 and card.read_bytes() == old and "Nothing was changed" in said, said)
    code, said = fresh(folder, card)
    new = card.read_bytes()
    check("a larger card is written", code == 0 and "The card is ready" in said, said)
    check("every piece is where it belongs", all(new[n * CHUNK:(n + 1) * CHUNK] == p for n, p in pieces.items()))
    check("it says before that everything goes", said.find("ERASES") in range(0, said.find("Type ERASE")), said)
    check("it writes nothing into the folder", sorted(p.name for p in folder.iterdir()) == ["new-card.data", "new-card.txt"])
    small = old[:7 * CHUNK]
    card.write_bytes(small)
    code, said = fresh(folder, card)
    check("a card that is too small stays as it is", code == 1 and card.read_bytes() == small and "too small" in said, said)
    card.write_bytes(old)
    (folder / "new-card.data").write_bytes(b"x" + b"".join(pieces.values())[1:])
    code, said = fresh(folder, card)
    check("a damaged file is noticed before anything is written", code == 1 and card.read_bytes() == old and "damaged" in said, said)
raise SystemExit(bool(failed))
