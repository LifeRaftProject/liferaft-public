#!/usr/bin/env python3
"""Turns the downloaded LoRa firmware into the library that the hub flashes from.

  python -I make_firmware.py DOWNLOADS OUT

Every file is looked at, not only its name: which chip it is made for, where in
the memory it belongs, and whether it is complete. The result is a folder with
each different file once, and `index.json`, which says what fits on which board.
"""
import collections
import hashlib
import json
import re
import struct
import sys
import tomllib
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ESP = {0: "esp32", 5: "esp32c3", 9: "esp32s3", 13: "esp32c6"}
UF2 = {0xADA52840: "nrf52840", 0xE48BFF56: "rp2040", 0xE48BFF59: "rp2350"}
# Where a program starts on an nRF52840 says which radio software from the
# maker of the chip has to be below it.
SOFT = {0x26000: "6.1.1", 0x27000: "7.3.0"}
ROLES = {"companion_radio_ble": "companion-bluetooth", "companion_radio_usb": "companion-usb", "repeater": "repeater", "room_server": "room-server"}
MIB = 1 << 20


class Library:
    def __init__(self, out):
        self.out, self.files = Path(out), {}
        (self.out / "files").mkdir(parents=True, exist_ok=True)
        self.wanted = {"index.json"}

    def keep(self, data, kind):
        digest = hashlib.sha256(data).hexdigest()
        name = f"files/{digest[:20]}.{kind}"
        if name not in self.wanted:
            path = self.out / name
            if not path.exists() or path.stat().st_size != len(data) or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                path.write_bytes(data)
            self.wanted.add(name)
        return {"file": name, "bytes": len(data), "sha256": digest}

    def tidy(self):
        """Removes files from an earlier run that nothing uses any more."""
        for path in (self.out / "files").iterdir():
            if f"files/{path.name}" not in self.wanted:
                path.unlink()


def esp_image(data):
    """Chip, start and flash size of a file that begins with the start-up program."""
    at = next((a for a in (0, 0x1000) if len(data) > a + 24 and data[a] == 0xE9), None)
    if at is None:
        raise ValueError("no start-up program in it")
    chip = ESP[struct.unpack_from("<H", data, at + 12)[0]]
    if (at == 0x1000) != (chip == "esp32"):
        raise ValueError(f"the start-up program of an {chip} is in the wrong place")
    end = 0
    table = data[0x8000:0x8C00]
    for i in range(0, len(table), 32):
        magic, _, _, start, size = struct.unpack_from("<HBBII", table, i)
        if magic != 0x50AA:
            break
        end = max(end, start + size)
    if not end:
        raise ValueError("no list of parts in it")
    size = 1 << (end - 1).bit_length()
    return chip, size, end


def uf2_image(data):
    """Chip, first and last address of a UF2 file, with every block checked."""
    if len(data) % 512 or not data:
        raise ValueError("cut off")
    count, family, low, high = len(data) // 512, None, 1 << 32, 0
    for n in range(count):
        a, b, flags, address, size, number, total, kind = struct.unpack_from("<8I", data, n * 512)
        end = struct.unpack_from("<I", data, n * 512 + 508)[0]
        if (a, b, end) != (0x0A324655, 0x9E5D5157, 0x0AB16F30) or flags != 0x2000 or size != 256 or (number, total) != (n, count):
            raise ValueError(f"block {n} is odd")
        family = family or kind
        if kind != family:
            raise ValueError("made for two chips")
        low, high = min(low, address), max(high, address + size)
    return UF2[family], low, high


def meshtastic(library, folder):
    for path in sorted(folder.glob("firmware-*.zip")):
        z = zipfile.ZipFile(path)
        names = set(z.namelist())
        for meta in sorted(n for n in names if n.endswith(".mt.json")):
            j = json.loads(z.read(meta))
            env, version = j["platformioTarget"], j["version"]
            entry = {"firmware": "meshtastic", "version": version, "role": "node", "env": env, "name": j.get("displayName", env),
                     "model": j.get("hwModel"), "supported": j.get("activelySupported", False)}
            md5 = {f["name"]: f for f in j["files"]}
            def read(name):
                data = z.read(name)
                if name in md5 and hashlib.md5(data).hexdigest() != md5[name]["md5"]:
                    raise ValueError(f"{name} is damaged")
                return data
            look = " with InkHUD" if j.get("has_inkhud") else " with touch screen" if j.get("has_mui") else ""
            if f"firmware-{env}-{version}.uf2" in names:
                data = read(f"firmware-{env}-{version}.uf2")
                chip, low, high = uf2_image(data)
                if low == 0:
                    # Brings the maker's radio software along, which the
                    # board's own loader doesn't write. It takes a programmer.
                    continue
                entry |= {"chip": chip, "look": look, "parts": [{"at": low, "end": high, **library.keep(data, "uf2")}]}
                if chip == "nrf52840":
                    entry["soft_device"] = SOFT[low]
            elif f"firmware-{env}-{version}.factory.bin" in names:
                data = read(f"firmware-{env}-{version}.factory.bin")
                chip, size, _ = esp_image(data)
                # The parts have other names on boards with little memory, but
                # always the same purpose.
                purpose = {"app1": "ota_1", "spiffs": "spiffs"}
                places = {p["subtype"]: (int(p["offset"], 16), int(p["size"], 16)) for p in j["part"]}
                parts = [{"at": 0, **library.keep(data, "bin")}]
                for f in j["files"]:
                    place = f.get("part_name")
                    if not place or f["name"] not in names or f["name"] == f"firmware-{env}-{version}.bin":
                        continue
                    more = read(f["name"])
                    at, room = places[purpose[place]]
                    if len(more) > room:
                        raise ValueError(f"{f['name']} doesn't fit into {place}")
                    parts.append({"at": at, **library.keep(more, "bin")})
                if len(parts) != 3:
                    raise ValueError(f"{env}: {len(parts)} parts instead of 3")
                entry |= {"chip": chip, "flash": size, "look": look, "parts": sorted(parts, key=lambda p: p["at"])}
            else:
                # Chips without USB, which need a cable of their own.
                continue
            yield env, entry


def meshcore(library, folder):
    pattern = re.compile(r"(?P<board>.+?)_(?P<role>companion_radio_ble|companion_radio_usb|repeater|room_server)-v(?P<version>[\d.]+)-(?P<commit>[0-9a-f]+)(-merged)?\.(bin|uf2)$", re.I)
    for path in sorted(folder.rglob("*")):
        if not path.is_file():
            continue
        found = pattern.match(path.name)
        if not found:
            raise SystemExit(f"what is {path.name}?")
        data = path.read_bytes()
        entry = {"firmware": "meshcore", "version": found["version"], "role": ROLES[found["role"].lower()], "env": found["board"],
                 "name": found["board"].replace("_", " "), "supported": True, "look": ""}
        if path.suffix == ".uf2":
            chip, low, high = uf2_image(data)
            entry |= {"chip": chip, "parts": [{"at": low, "end": high, **library.keep(data, "uf2")}]}
            if chip == "nrf52840":
                entry["soft_device"] = SOFT[low]
        else:
            chip, size, _ = esp_image(data)
            entry |= {"chip": chip, "flash": size, "parts": [{"at": 0, **library.keep(data, "bin")}]}
        yield found["board"], entry


def main():
    downloads, out = Path(sys.argv[1]), sys.argv[2]
    library = Library(out)
    table = tomllib.loads((HERE / "radios.toml").read_text(encoding="utf8"))["board"]
    slug = lambda name: re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    boards, where = {}, {}
    for b in table:
        key = slug(b["name"])
        boards[key] = {"name": b["name"], **{k: b[k] for k in ("note", "psram") if k in b}}
        for firmware in ("meshtastic", "meshcore"):
            for env in b[firmware]:
                if (firmware, env) in where:
                    raise SystemExit(f"{env} is listed twice")
                where[firmware, env] = key
    unused = set(where)
    images = []
    [mt] = [p for p in (downloads / "meshtastic").iterdir() if p.is_dir() and p.name != "erase"]
    [mc] = (downloads / "meshcore").iterdir()
    for firmware, found in (("meshtastic", meshtastic(library, mt)), ("meshcore", meshcore(library, mc))):
        for env, entry in found:
            unused.discard((firmware, env))
            key = where.get((firmware, env))
            if key is None:
                key = slug(entry["name"])
                # The same name from both projects isn't proof of the same board.
                if key in boards and boards[key].get("only") != firmware:
                    key += f"-{firmware}"
                boards.setdefault(key, {"name": entry["name"] if entry["name"] != env or firmware == "meshcore" else env, "only": firmware})
            entry.pop("name")
            images.append({"key": slug(f"{firmware}-{env}-{entry['role']}"), "board": key, **entry})
    if unused:
        raise SystemExit(f"not in the downloads: {sorted(unused)}")
    keys = collections.Counter(i["key"] for i in images)
    if keys.most_common(1)[0][1] > 1:
        raise SystemExit(f"two with one name: {keys.most_common(3)}")
    chips = collections.defaultdict(set)
    for i in images:
        chips[i["board"]].add(i["chip"])
    mixed = {b: c for b, c in chips.items() if len(c) > 1}
    if mixed:
        raise SystemExit(f"boards with two kinds of chips: {mixed}")
    for key, board in boards.items():
        [board["chip"]] = chips[key]
        board.pop("only", None)
    erase = []
    for path in sorted((downloads / "meshtastic/erase").glob("Meshtastic_nRF52_factory_erase_*.uf2")):
        data = path.read_bytes()
        chip, low, high = uf2_image(data)
        erase.append({"chip": chip, "soft_device": SOFT[low], "parts": [{"at": low, "end": high, **library.keep(data, "uf2")}]})
    library.tidy()
    index = {"what": "Life Raft firmware 1", "boards": dict(sorted(boards.items())), "images": images, "erase": erase}
    (library.out / "index.json").write_text(json.dumps(index, indent=1), encoding="utf8")
    total = sum(p.stat().st_size for p in (library.out / "files").iterdir())
    both = sum(len({i["firmware"] for i in images if i["board"] == b}) == 2 for b in boards)
    print(f"{len(images)} images for {len(boards)} boards, {both} of them in both projects, {len(library.wanted) - 1} files, {total / 1e6:.0f} MB")
    print("by chip:", dict(collections.Counter(b["chip"] for b in boards.values())), "erase files:", [e["soft_device"] for e in erase])


if __name__ == "__main__":
    main()
