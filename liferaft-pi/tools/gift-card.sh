#!/bin/bash
# Makes a memory card image for a Life Raft that belongs to somebody else. As root in Ubuntu.
#
#     tools/gift-card.sh OUT [--zone NAME] [--country CC] [--size GB] [--large]
#
#   OUT      a new, empty folder outside this project. It gets two folders:
#              "Pi card"          for any Windows PC: "Write this card.cmd" puts Life Raft on a memory card in a USB reader
#              "Keep in private"  the sheet with the first passwords, for the owner only, and what later updates are made from
#   --zone   the time zone of that person, for example America/Chicago. Etc/UTC unless you say otherwise
#   --country optional two-letter Wi-Fi regulatory country; otherwise worldwide defaults
#   --size   how large the card is, in GB. 32 unless you say otherwise
#   --large  also the large repair guides (needs a card of 128 GB)
#
# It starts from nothing: words that name no place (the new owner says where they are on the first start), new passwords, a new
# card number, and only what is in LIFERAFT_GIFT_LIBRARY, a folder that you have put together for this: documents, archives and,
# if you want one on the card, maps (name it in LIFERAFT_GIFT_MAP). It never looks at the folder "card", at a copy of a card, or
# at a hub that is in use. Before it says that the card is good, it takes the finished image apart and looks for folders of this
# computer, for the local words of editions/general.toml if you have it, and for the names in PRIVATE_WORDS, a file with one
# word on each line that you may name in the environment.
#
# Each card has its own passwords, so make a new one for every person. It writes no memory card.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
. "$here/tools/dev/settings.sh" || exit $?
who=$LIFERAFT_USER
: "${LIFERAFT_GIFT_LIBRARY:?Set LIFERAFT_GIFT_LIBRARY to a curated redistribution library}"
[ -d "$LIFERAFT_GIFT_LIBRARY/documents" ] && [ -d "$LIFERAFT_GIFT_LIBRARY/archives" ] || { echo "The curated library must contain documents and archives."; exit 2; }
home=$(getent passwd "$who" | cut -d: -f6)
everyday=$home/.cache/liferaft
export LIFERAFT_CACHE=$everyday/gift
[ "$(id -u)" = 0 ] || { echo "This has to run as root."; exit 1; }
[ $# -gt 0 ] || { sed -n '2,/^set/{/^set/!p}' "$0"; exit 2; }
out=$1 gb=32 large='' zone=Etc/UTC country=; shift
while [ $# -gt 0 ]; do
    case $1 in
    --size) gb=$2; shift 2 ;;
    --zone) zone=$2; shift 2 ;;
    --country) country=$2; shift 2 ;;
    --large) large=yes; shift ;;
    *) echo "What is $1?"; exit 2 ;;
    esac
done
[[ $gb =~ ^[0-9]+$ ]] && [ "$gb" -ge 16 ] || { echo "The size is a number of GB, 16 or more."; exit 2; }
[[ $zone =~ ^[A-Za-z_]+(/[A-Za-z_-]+)+$ ]] && [ -f "/usr/share/zoneinfo/$zone" ] || { echo "There is no time zone $zone."; exit 2; }
[[ -z $country || $country =~ ^[A-Z]{2}$ ]] || { echo "Country must be two uppercase letters."; exit 2; }
mkdir -p "$out"; out=$(cd "$out" && pwd)
case $out/ in "$here"/*) echo "Choose a folder outside this project."; exit 1 ;; esac
[ -z "$(ls -A "$out")" ] || { echo "$out isn't empty. Every card gets a folder of its own."; exit 1; }
as() { runuser -u "$who" -- env HOME="$home" "$@"; }
as mkdir -p "$LIFERAFT_CACHE"
. "$here/tools/dev/alone.sh"
[ -e "$LIFERAFT_CACHE/pios" ] || as ln -s "$everyday/pios" "$LIFERAFT_CACHE/pios"
work=$LIFERAFT_CACHE
# The words for somebody else name no place. In the public source, content/ is that already.
neutral=$here/editions/world
[ -d "$neutral" ] || neutral=$here/content
# Local words that must not turn up on the card, where there is such a list.
never=$here/editions/general.toml
[ -f "$never" ] || never=-

echo "1 of 5  The program, with words that name no place"
as env LIFERAFT_CONTENT="$neutral" bash "$here/tools/dev/image/programs.sh"
program=$work/target/aarch64-unknown-linux-musl/release/liferaft tool=$work/target/debug/liferaft
as env LIFERAFT_CONTENT="$neutral" "$tool" check > "$work/check.txt"

as timeout 200 unshare -Urn sh -c "ip link set lo up; python3 '$here/tools/crawl.py' '$tool' '$never'"

echo "2 of 5  The files that anybody may have"
rm -rf --one-file-system "$work/library"; mkdir -p "$work"/library/{documents,text,archives,maps,apps}
# Gift input is deliberately separate from the owner library. Populate only reviewed, redistributable assets.
documents=$LIFERAFT_GIFT_LIBRARY/documents archives=$LIFERAFT_GIFT_LIBRARY/archives
if [ "$never" != - ]; then
    ids=$(python3 -c 'import sys, tomllib; print(*tomllib.load(open(sys.argv[1], "rb"))["documents"]["keep"])' "$never")
else
    ids=$(for file in "$documents"/*-[a-z][a-z].*; do [ ! -e "$file" ] || { name=${file##*/}; echo "${name%-??.*}"; }; done | sort -u)
fi
for id in $ids; do
    found=''
    for file in "$documents/$id"-[a-z][a-z].*; do [ -e "$file" ] || continue; cp "$file" "$work/library/documents/"; found=yes; done
    [ -n "$found" ] || { echo "There is no document $id."; exit 1; }
    for file in "$here/build/text/$id"-[a-z][a-z].txt; do [ ! -e "$file" ] || cp "$file" "$work/library/text/"; done
done
# Whatever the curated folder holds, the large ones only on a large card.
for book in "$archives"/*.zim; do
    [ -e "$book" ] || continue
    case ${book##*/} in wikipedia_es_top_mini_* | ifixit_*) [ -n "$large" ] || continue ;; esac
    cp "$book" "$work/library/archives/"
done
# No map by default: the other person's region isn't this one.
if [ -n "${LIFERAFT_GIFT_MAP:-}" ]; then
    [[ $LIFERAFT_GIFT_MAP =~ ^[A-Za-z0-9_.-]+\.pmtiles$ ]] && [ -f "$LIFERAFT_GIFT_LIBRARY/maps/$LIFERAFT_GIFT_MAP" ] || { echo "There is no map $LIFERAFT_GIFT_MAP in the curated library."; exit 2; }
    cp "$LIFERAFT_GIFT_LIBRARY/maps/$LIFERAFT_GIFT_MAP" "$work/library/maps/"
fi
for app in "$here"/build/apps/Meshtastic-*.apk; do [ ! -e "$app" ] || cp "$app" "$work/library/apps/"; done

echo "3 of 5  New passwords, for this card only"
rm -rf --one-file-system "$work/setup"; mkdir -p "$out/Keep in private"; (umask 077; mkdir -p "$work/setup"; "$tool" new-setup --out "$work/setup" --sheet "$out/Keep in private/START HERE.html" > /dev/null)
card=$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')

echo "4 of 5  Making the card. This takes a while."
[ -x "$everyday/kiwix-pi/kiwix-serve" ] || { echo "The book reader for the Pi is missing: $everyday/kiwix-pi"; exit 1; }
mkdir -p "$work/image"
( cd "$here/image"
  PYTHONDONTWRITEBYTECODE=1 python3 build.py system boot data disk --work "$work/image" --base "$work/pios/base.img" \
      --program "$program" --kiwix "$everyday/kiwix-pi/kiwix-serve" --key ../keys/updates.key --login raft --zone "$zone" --country "$country" \
      --setup "$work/setup" --card "$card" --size $((gb * 960000000 / 4194304 * 4194304)) \
      --library "documents=$work/library/documents" --library "text=$work/library/text" --library "firmware=$here/build/firmware" \
      --library "maps=$work/library/maps" --library "apps=$work/library/apps" --library "archives=$work/library/archives" )

echo "5 of 5  Taking it apart again, to look for anything that is not for others"
python3 "$here/tools/card-check.py" "$work/image/card.img" "$never" ${PRIVATE_WORDS:+"$PRIVATE_WORDS"} | tee "$work/found.txt"
give="$out/Pi card" keep="$out/Keep in private"
mkdir -p "$give/tools"
( cd "$here/image"; PYTHONDONTWRITEBYTECODE=1 python3 build.py pack --work "$work/image" --to "$give" )
mv "$give"/system-*.sqfs "$keep/"
cp "$here/tools/card/card.ps1" "$here/tools/card/Card.cs" "$give/tools/"
cp "$here/tools/card/Write this card.cmd" "$here/tools/card/READ ME.txt" "$give/"
python3 - "$give" "$here" "$gb" "$work/check.txt" "$work/found.txt" "$zone" <<'END'
import datetime, hashlib, json, pathlib, re, sys
out, here, gb, check, found, zone = sys.argv[1:]
out = pathlib.Path(out)
version = re.search(r'^version = "(.*)"', pathlib.Path(here, "Cargo.toml").read_text(), re.M)[1]
content = next(l.split(" ", 1)[1] for l in pathlib.Path(check).read_text().splitlines() if l.startswith("content "))
(out / "record.json").write_text(json.dumps({
    "product": "Life Raft", "version": version, "edition": "worldwide", "hardware": "Raspberry Pi 4 Model B", "content_version": content,
    "built": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "smallest_card_gb": int(gb), "time_zone": zone,
    "looked_for_private_data": pathlib.Path(found).read_text().splitlines()[-1], "signature": None,
    "tested": "not on a real Raspberry Pi"}, indent=1) + "\n")
lines = []
for p in sorted(p for p in out.rglob("*") if p.is_file()):
    with open(p, "rb") as f:
        lines.append(f"{hashlib.file_digest(f, 'sha256').hexdigest()} *{p.relative_to(out).as_posix()}\n")
(out / "SHA256SUMS").write_text("".join(lines))
print(f"{out}: version {version}, {sum(p.stat().st_size for p in out.rglob('*') if p.is_file()) / 1e9:.1f} GB")
END
rm -rf --one-file-system "$work/setup"
echo "Print \"START HERE.html\" and give it only to the person who gets this card."
