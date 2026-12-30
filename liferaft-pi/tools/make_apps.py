#!/usr/bin/env python3
"""Checks the downloaded phone apps and puts them where the card is made from.

  python3 -I make_apps.py DOWNLOADS OUT
  python3 -I make_apps.py --look FILE.apk ...

An app file carries the signature of the people who made it, over every byte
in the file. Android refuses an app whose signature is wrong. This does the
same check here, before the file goes into the library, and compares whose
signature it is with `apps.toml`. OUT gets the newest version of each app,
under a name that people understand, such as `Meshtastic-2.8.5.apk`.

Use a fresh OUT under a trusted private directory with a single writer.
Needs only Python and the openssl program. The files are read, never run.
How the signature is laid out: https://source.android.com/docs/security/features/apksigning/v2
"""
import hashlib
import io
import os
import stat
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import tomllib
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent

V2, V3, V31 = 0x7109871A, 0xF05368C0, 0x1B93AD61
# What each signature is made with: the hash, and how the RSA number is filled.
KINDS = {
    0x0101: ("sha256", "pss"),
    0x0102: ("sha512", "pss"),
    0x0103: ("sha256", ""),
    0x0104: ("sha512", ""),
    0x0201: ("sha256", ""),
    0x0202: ("sha512", ""),
}
PIECE = 1 << 20


class Reader:
    """Reads the nested, length-first lists that signatures are made of."""

    def __init__(self, data):
        self.data, self.at = data, 0

    def number(self):
        (n,) = struct.unpack_from("<I", self.data, self.at)
        self.at += 4
        return n

    def piece(self):
        n = self.number()
        if self.at + n > len(self.data):
            raise ValueError("a part of the signature is longer than the signature")
        out = self.data[self.at : self.at + n]
        self.at += n
        return out

    def pieces(self):
        inner = Reader(self.piece())
        out = []
        while inner.at < len(inner.data):
            out.append(inner.piece())
        return out


def ends(data):
    """Where the list of files starts, and where the end record starts."""
    end = data.rfind(b"PK\x05\x06", max(0, len(data) - 65_557))
    if end < 0:
        raise ValueError("not an app file")
    (listing,) = struct.unpack_from("<I", data, end + 16)
    return listing, end


def blocks(data, listing):
    """The signature blocks, by id, and where they start."""
    if data[listing - 16 : listing] != b"APK Sig Block 42":
        raise ValueError("this file carries no signature over the whole file")
    (size,) = struct.unpack_from("<Q", data, listing - 24)
    start = listing - size - 8
    out, at = {}, start + 8
    while at < listing - 24:
        (n, kind) = struct.unpack_from("<QI", data, at)
        out[kind] = data[at + 12 : at + 8 + n]
        at += 8 + n
    return out, start


def digest(data, start, listing, end, name):
    """The hash of the whole file, made from the hashes of its pieces."""
    tail = bytearray(data[end:])
    struct.pack_into("<I", tail, 16, start)
    parts, count = b"", 0
    for section in (memoryview(data)[:start], memoryview(data)[listing:end], memoryview(bytes(tail))):
        for at in range(0, len(section), PIECE):
            piece = section[at : at + PIECE]
            h = hashlib.new(name, b"\xa5" + struct.pack("<I", len(piece)))
            h.update(piece)
            parts += h.digest()
            count += 1
    return hashlib.new(name, b"\x5a" + struct.pack("<I", count) + parts).digest()


def signed(folder, name, filling, key, signature, words):
    """Asks openssl whether this key really signed these words."""
    for file, content in (("key.der", key), ("signature", signature), ("words", words)):
        (folder / file).write_bytes(content)
    subprocess.run(
        ["openssl", "pkey", "-pubin", "-inform", "DER", "-in", folder / "key.der", "-out", folder / "key.pem"],
        check=True,
        capture_output=True,
    )
    command = ["openssl", "dgst", f"-{name}", "-verify", folder / "key.pem", "-signature", folder / "signature"]
    if filling:
        command += ["-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:-1"]
    return subprocess.run([*command, folder / "words"], capture_output=True).returncode == 0


def certificate(folder, der):
    """Who the certificate names, and its own key."""
    (folder / "cert.der").write_bytes(der)

    def told(what):
        command = ["openssl", "x509", "-inform", "DER", "-in", folder / "cert.der", "-noout", what]
        return subprocess.run(command, check=True, capture_output=True, text=True).stdout

    (folder / "cert.pem").write_text(told("-pubkey"))
    key = subprocess.run(
        ["openssl", "pkey", "-pubin", "-in", folder / "cert.pem", "-outform", "DER"], check=True, capture_output=True
    ).stdout
    return told("-subject").strip().removeprefix("subject=").strip(), key


def makers(data):
    """Checks every signature. Gives the way it was signed, and by whom."""
    listing, end = ends(data)
    found, start = blocks(data, listing)
    out = []
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        for kind, way in ((V31, "3.1"), (V3, "3"), (V2, "2")):
            if kind not in found:
                continue
            for signer in Reader(found[kind]).pieces():
                signer = Reader(signer)
                words = signer.piece()
                if kind != V2:
                    signer.at += 8
                signatures, key = [Reader(s) for s in signer.pieces()], signer.piece()
                inner = Reader(words)
                digests = {}
                for d in inner.pieces():
                    d = Reader(d)
                    algorithm = d.number()
                    digests[algorithm] = d.piece()
                chain = inner.pieces()
                good = 0
                for s in signatures:
                    algorithm = s.number()
                    if algorithm not in KINDS:
                        continue
                    name, filling = KINDS[algorithm]
                    if digests.get(algorithm) != digest(data, start, listing, end, name):
                        raise ValueError(f"the file was changed after it was signed (way {way})")
                    if not signed(folder, name, filling, key, s.piece(), words):
                        raise ValueError(f"the signature is wrong (way {way})")
                    good += 1
                if not good:
                    raise ValueError(f"no signature here can be checked (way {way})")
                subject, own = certificate(folder, chain[0])
                if own != key:
                    raise ValueError("the signature was made with another key than the certificate's")
                out.append((way, hashlib.sha256(chain[0]).hexdigest(), subject))
    if not out:
        raise ValueError("this file carries no signature over the whole file")
    return out


def manifest(data):
    """The facts from the app's own description, which is packed XML."""
    strings, names, out = [], [], {"uses-permission": [], "uses-feature": []}
    at = struct.unpack_from("<H", data, 2)[0]
    while at < len(data):
        kind, head, size = struct.unpack_from("<HHI", data, at)
        if kind == 0x0001:
            count, _, flags, first, _ = struct.unpack_from("<5I", data, at + 8)
            for i in range(count):
                (offset,) = struct.unpack_from("<I", data, at + head + 4 * i)
                strings.append(text(data, at + first + offset, flags & 0x100))
        elif kind == 0x0180:
            names = struct.unpack_from(f"<{(size - head) // 4}I", data, at + head)
        elif kind == 0x0102:
            _, tag, first, step, count = struct.unpack_from("<IIHHH", data, at + 16)
            found = {}
            for i in range(count):
                place = at + 16 + first + i * step
                _, name, raw, _, _, sort, value = struct.unpack_from("<IIIHBBI", data, place)
                key = names[name] if name < len(names) else strings[name]
                found[key] = strings[value] if sort == 3 else value
            tag = strings[tag]
            if tag == "manifest":
                out |= {"package": found.get("package"), "code": found.get(0x0101021B), "version": found.get(0x0101021C)}
            elif tag == "uses-sdk":
                out |= {"oldest": found.get(0x0101020C), "made for": found.get(0x01010270)}
            elif tag == "uses-permission":
                out[tag].append(found.get(0x01010003))
            elif tag == "uses-feature" and found.get(0x0101028E, 1):
                out[tag].append(found.get(0x01010003))
        at += size
    return out


def text(data, at, short):
    """One word from the word list."""
    if short:
        for _ in range(2):
            n = data[at]
            at += 1
            if n & 0x80:
                n = (n & 0x7F) << 8 | data[at]
                at += 1
        return data[at : at + n].decode("utf-8", "replace")
    (n,) = struct.unpack_from("<H", data, at)
    at += 2
    if n & 0x8000:
        n = (n & 0x7FFF) << 16 | struct.unpack_from("<H", data, at)[0]
        at += 2
    return data[at : at + 2 * n].decode("utf-16-le", "replace")


# Android's version number for each step of its own counting. Only the ones an
# app is likely to name as the oldest it works with.
ANDROID = {21: "5", 22: "5.1", 23: "6", 24: "7", 25: "7.1", 26: "8", 27: "8.1", 28: "9", 29: "10", 30: "11", 31: "12"}
ANDROID |= {33: "13", 34: "14", 35: "15", 36: "16"}


def look(file):
    """Reads one app file, prints what it is, and gives the facts and who signed it."""
    data = file.read_bytes()
    print(file.name)
    print(f"  size      {len(data)}")
    checksum = hashlib.sha256(data).hexdigest()
    print(f"  sha256    {checksum}")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        broken = z.testzip()
        if broken:
            raise ValueError(f"{broken} in it is damaged")
        facts = manifest(z.read("AndroidManifest.xml"))
        chips = sorted({n.split("/")[1] for n in z.namelist() if n.startswith("lib/") and n.count("/") == 2})
    print(f"  package   {facts['package']}")
    print(f"  version   {facts['version']} ({facts['code']})")
    print(f"  Android   {ANDROID.get(facts['oldest'], '?')} or newer (level {facts['oldest']})")
    print(f"  chips     {' '.join(chips) or 'any'}")
    print(f"  must have {' '.join(map(str, facts['uses-feature'])) or 'nothing special'}")
    print(f"  may ask   {' '.join(str(p).rsplit('.', 1)[-1] for p in facts['uses-permission'])}")
    signers = makers(data)
    for way, sha256, subject in signers:
        print(f"  signed    good, way {way}, by {subject}")
        print(f"            certificate {sha256}")
    facts["sha256"] = checksum
    return facts, {sha256 for _, sha256, _ in signers}


def catalog_version(version, file):
    """Match crates/core/src/catalog.rs::version before replacing the previous apps."""
    words = version.split() if isinstance(version, str) else []
    if not words or not re.fullmatch(r"[0-9][0-9A-Za-z.-]*", words[0]):
        raise ValueError(f"{file.name} has a version the hub cannot list. Choose another release.")
    return words[0]


def check_destination(out, downloads):
    """Use a new sibling of previous releases, never update a set in place."""
    if ".." in out.parts or os.path.lexists(out):
        raise ValueError("Choose a new output folder. Existing output is never replaced.")
    trusted = {0, os.geteuid(), Path(out.anchor).stat().st_uid} if os.name == "posix" else set()
    for folder in out.parents:
        info = folder.lstat()
        if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Use a local output path without links or junctions.")
        if os.name == "posix":
            if info.st_uid not in trusted or (info.st_mode & 0o022 and not info.st_mode & stat.S_ISVTX):
                raise ValueError("Use a trusted output path.")
            if folder == out.parent and (info.st_uid != os.geteuid() or info.st_mode & 0o022):
                raise ValueError("Use a private output parent you control.")
    if out.is_relative_to(Path(downloads).resolve()):
        raise ValueError("Keep output outside the input folder.")


def sync_directory(folder):
    if os.name == "posix":
        fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def prepare_set(out, wanted):
    stage = Path(tempfile.mkdtemp(prefix=".apps-", dir=out.parent))
    created = []
    try:
        for name, (file, checksum) in wanted.items():
            target = stage / name
            with file.open("rb") as source, target.open("x+b") as copy:
                created.append(target)
                shutil.copyfileobj(source, copy)
                copy.flush()
                os.fsync(copy.fileno())
                copy.seek(0)
                if hashlib.file_digest(copy, "sha256").hexdigest() != checksum:
                    raise ValueError("A copy differs from the checked input. Start again.")
        sync_directory(stage)
        if os.path.lexists(out):
            raise ValueError("Output appeared during preparation. Choose another folder.")
        stage.rename(out)
    except BaseException:
        if stage.exists():
            for target in created:
                target.unlink(missing_ok=True)
            stage.rmdir()
        raise
    try:
        sync_directory(out.parent)
    except OSError as error:
        raise OSError("Output created, but durability is uncertain. Recheck before use.") from error


def main(downloads, out):
    known = {a["package"]: a for a in tomllib.loads((HERE / "apps.toml").read_text("utf-8"))["app"]}
    newest = {}
    for file in sorted(Path(downloads).rglob("*.apk")):
        facts, signers = look(file)
        app = known.get(facts["package"])
        if not app:
            raise ValueError(f"{file.name} is not an app that apps.toml knows")
        if signers != {app["certificate"]}:
            raise ValueError(f"{file.name} is not signed by the makers of {app['name']}")
        if facts["code"] > newest.get(app["name"], (0,))[0]:
            newest[app["name"]] = (facts["code"], facts["version"], file, facts["sha256"])
    if missing := known.keys() - {p for p, a in known.items() if a["name"] in newest}:
        raise ValueError(f"no file for {', '.join(sorted(missing))}")
    out = Path(out).absolute()
    wanted = {
        f"{name}-{catalog_version(version, file)}.apk": (file, checksum)
        for name, (_, version, file, checksum) in newest.items()
    }
    # The Hub checks the entire filename in catalog.rs::safe_file_name.
    for name, (file, _) in wanted.items():
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]*[.]apk", name):
            raise ValueError("Unsupported catalog filename.")
        if len(name.encode("utf-8")) > 200:
            raise ValueError(f"{file.name} would exceed the hub's 200-byte filename limit. Choose another release.")
    check_destination(out, downloads)
    prepare_set(out, wanted)
    for name in wanted:
        print(f"{name} is ready")


if __name__ == "__main__":
    try:
        if sys.argv[1:2] == ["--look"]:
            for name in sys.argv[2:]:
                look(Path(name))
        else:
            main(*sys.argv[1:])
    except (OSError, ValueError, KeyError, struct.error, zipfile.BadZipFile) as e:
        sys.exit(f"NOT GOOD: {e}")
