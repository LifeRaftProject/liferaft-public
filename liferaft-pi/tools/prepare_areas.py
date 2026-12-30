"""Validate a local postal list and optionally activate it in private offline state."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import unicodedata

LIMIT = 16 * 1024 * 1024
ROWS = 200_000
COUNTRIES = Path(__file__).resolve().parents[1] / "crates/core/src/countries.txt"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_file(path, cap, directory=None):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as source:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= cap:
            raise ValueError("Expected a nonempty regular file within the size limit.")
        data = source.read(cap + 1)
        if len(data) != info.st_size:
            raise ValueError("File size changed during preparation.")
        return data


def clean(value):
    return all(unicodedata.category(c) not in {"Cc", "Cf", "Zl", "Zp", "Cs"} for c in value)


def validate(data, country, expected_rows):
    if not 0 < len(data) <= LIMIT or not 0 < expected_rows <= ROWS:
        raise ValueError("File exceeds the supported range.")
    if not data.endswith(b"\n") or data.count(b"\n") != expected_rows:
        raise ValueError("Check the expected row count and final newline.")
    decimal = re.compile(r"[+-]?[0-9]+(?:\.[0-9]+)?")
    for number, raw in enumerate(data[:-1].split(b"\n"), 1):
        raw = raw.removesuffix(b"\r")
        error = ValueError(f"Invalid postal row {number}.")
        if len(raw) > 2048 or raw.count(b"\t") != 11:
            raise error
        try:
            fields = raw.decode("utf-8").split("\t")
        except UnicodeDecodeError:
            raise error from None
        if any(not clean(v) or v.strip() != v for v in fields):
            raise error
        code, postal, town, region, _, _, _, _, _, lat, lon, accuracy = fields
        label = f"{town}, {region}" if region else town
        if code != country or not postal or not town or len(label) > 80:
            raise error
        if not decimal.fullmatch(lat) or not decimal.fullmatch(lon):
            raise error
        if abs(float(lat)) > 85 or abs(float(lon)) > 180 or accuracy not in ("", "1", "2", "3", "4", "5", "6"):
            raise error


def publish(directory, name, data, replace=False):
    temp = ".areas-" + secrets.token_hex(16)
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory)
    try:
        with os.fdopen(fd, "wb") as out:
            if out.write(data) != len(data):
                raise OSError("Incomplete write.")
            out.flush()
            os.fsync(out.fileno())
        if read_file(temp, len(data), directory) != data:
            raise ValueError("Staged bytes differ from the verified input.")
        if replace:
            os.replace(temp, name, src_dir_fd=directory, dst_dir_fd=directory)
        else:
            os.link(temp, name, src_dir_fd=directory, dst_dir_fd=directory)
    finally:
        try:
            os.unlink(temp, dir_fd=directory)
        except FileNotFoundError:
            pass


def activate(folder, receipt, data, previous):
    import fcntl

    directory = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(directory)
        if info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise ValueError("Use an existing private directory owned by this account.")
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        base = "areas-" + receipt["country"]
        target = base + ".tsv"
        try:
            current = digest(read_file(target, LIMIT, directory))
        except FileNotFoundError:
            current = None
        if previous != current:
            raise ValueError("Destination changed. Review its checksum before replacing it.")
        # Make the matching provenance durable before exposing the new list.
        credit = f"{base}-{receipt['sha256']}.json"
        record = (json.dumps(receipt, sort_keys=True, ensure_ascii=False) + "\n").encode()
        try:
            existing = read_file(credit, len(record), directory)
        except FileNotFoundError:
            publish(directory, credit, record)
        else:
            if existing != record:
                raise ValueError("Conflicting source record for these bytes.")
        os.fsync(directory)
        publish(directory, target, data, replace=current is not None)
        os.fsync(directory)
    finally:
        os.close(directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("tsv", type=Path)
    for name in ("country", "source", "revision", "license", "attribution", "sha256"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--rows", type=int, required=True)
    parser.add_argument("--activate-in", type=Path, help="Existing private, offline preparation directory")
    parser.add_argument("--replace-sha256", help="Expected digest of an existing list to replace")
    args = parser.parse_args()
    if not hasattr(os, "O_NOFOLLOW") or not hasattr(os, "O_DIRECTORY"):
        parser.error("Use a Linux preparation environment.")
    try:
        countries = {line.split("\t")[0] for line in COUNTRIES.read_text(encoding="utf-8").splitlines()
                     if not line.startswith("#")}
        if not re.fullmatch("[A-Z]{2}", args.country) or args.country not in countries:
            raise ValueError("Choose a supported two-letter country.")
        receipt = {name: getattr(args, name) for name in ("country", "source", "revision", "license", "attribution")}
        if any(not value.strip() or len(value) > 512 or not clean(value) for value in receipt.values()):
            raise ValueError("Provide a source, revision, license and attribution on single lines.")
        if args.replace_sha256 is not None and args.activate_in is None:
            raise ValueError("Replacement requires an explicit destination.")
        for checksum in (args.sha256, args.replace_sha256):
            if checksum is not None and not re.fullmatch("[0-9a-f]{64}", checksum):
                raise ValueError("Expected a lowercase SHA-256 digest.")
        data = read_file(args.tsv, LIMIT)
        if digest(data) != args.sha256:
            raise ValueError("Input checksum mismatch.")
        validate(data, args.country, args.rows)
        receipt.update(sha256=args.sha256, rows=args.rows, bytes=len(data), format="postal-tsv-12-v1")
        if args.activate_in is not None:
            activate(args.activate_in, receipt, data, args.replace_sha256)
    except ValueError as error:
        parser.error(str(error))
    except OSError:
        parser.error("Local file operation failed. Check available space, permissions and active checksum before retrying.")
    print(json.dumps(dict(receipt, activated=args.activate_in is not None), sort_keys=True))


if __name__ == "__main__":
    main()
