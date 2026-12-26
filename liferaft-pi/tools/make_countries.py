#!/usr/bin/env python3
"""Makes crates/core/src/countries.txt: all countries, with the time zones in each.

    tools/make_countries.py [FOLDER]    from iso3166.tab and zone.tab, usually in /usr/share/zoneinfo

Both tables belong to the time zone database and are in the public domain. The names are the ones in there, apart from three that
stand under another letter than people look for. The table puts the time zones of a country in the order of the map. Here the one of
its capital comes first, because that is what the setup offers.
"""
import re
import sys
import unicodedata
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "crates/core/src/countries.txt"
NAMES = {"GB": "United Kingdom", "KP": "North Korea", "KR": "South Korea"}
CAPITALS = [
    "Australia/Sydney",
    "America/Sao_Paulo",
    "America/Toronto",
    "Pacific/Pohnpei",
    "Europe/Moscow",
    "Europe/Kyiv",
    "Asia/Tashkent",
]
HEAD = """\
# Countries and the time zones in each, out of iso3166.tab and zone.tab of the
# time zone database {version}, which are in the public domain. The list helps
# people to find a time zone. It takes no side about whose land is whose.
# Made by tools/make_countries.py, so change that and not this file.
"""


def rows(path):
    return [line.split("\t") for line in path.read_text(encoding="utf8").splitlines() if line and not line.startswith("#")]


def plain(name):
    return unicodedata.normalize("NFD", name).encode("ascii", "ignore").decode().lower()


def main():
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "/usr/share/zoneinfo")
    version = re.match(r"# version (\S+)", (folder / "tzdata.zi").read_text(encoding="utf8")).group(1)
    zones = {}
    for code, _, zone, *_ in rows(folder / "zone.tab"):
        zones.setdefault(code, []).append(zone)
    unknown = set(CAPITALS) - {zone for all_in_one in zones.values() for zone in all_in_one}
    if unknown:
        sys.exit(f"The table no longer has {', '.join(sorted(unknown))}. Look for the new names.")
    for all_in_one in zones.values():
        all_in_one.sort(key=lambda zone: zone not in CAPITALS)
    countries = [(code, NAMES.get(code, name)) for code, name in rows(folder / "iso3166.tab")]
    lines = [f"{code}\t{name}\t{' '.join(zones.get(code, []))}" for code, name in sorted(countries, key=lambda c: plain(c[1]))]
    OUT.write_text(HEAD.format(version=version) + "\n".join(lines) + "\n", encoding="utf8", newline="\n")
    print(f"{OUT}: {len(lines)} countries, {sum(map(len, zones.values()))} time zones, {version}")


if __name__ == "__main__":
    main()
