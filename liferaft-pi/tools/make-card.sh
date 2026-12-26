#!/bin/bash
# Makes the new memory card, ready for "2 Write the new card.cmd". As root in
# Ubuntu. "Make the new card.cmd" starts it from Windows.
#
#     tools/make-card.sh [--check] [--fresh] [--empty-card]
#
#   --check       only says whether everything it needs is there
#   --fresh       new first passwords, instead of the ones from the last try
#   --empty-card  there is no old card, so nothing is taken over from it
#
# It only reads the old card's copy, and never touches a real card. What it
# makes goes into the folder "card".
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
. "$here/tools/dev/settings.sh" || exit $?
who=$LIFERAFT_USER
home=$(getent passwd "$who" | cut -d: -f6) || true
[ -n "$home" ] || { echo "There is no user $who in this Ubuntu."; exit 1; }
cache=$home/.cache/liferaft
card=$here/card
setup=$cache/final-setup
check='' fresh='' empty=''
for word in "$@"; do
    case $word in
    --check) check=yes ;;
    --fresh) fresh=yes ;;
    --empty-card) empty=yes ;;
    *) echo "What is $word?"; exit 1 ;;
    esac
done
[ "$(id -u)" = 0 ] || { echo "This has to run as root."; exit 1; }
if [ -e "$card/written.txt" ]; then
    echo "The folder \"card\" holds the files of a card that is in use. Updates need them, so nothing was changed."
    exit 1
fi
. "$here/tools/dev/alone.sh"

echo "1 of 5  Looking for everything it needs"
missing=''
need() { [ -e "$1" ] || { echo "  missing: $1"; echo "           $2"; missing=yes; }; }
need "$cache/pios/base.img" "Raspberry Pi OS Lite, unpacked"
need "$here/keys/updates.key" "the public half of the key for updates"
need "$LIFERAFT_DOCUMENTS" "the guides"
need "$LIFERAFT_ARCHIVES" "Wikipedia and the other archives"
need "$here/build/text" "the text copies of the guides (tools/make_text.py)"
need "$here/build/firmware/index.json" "the radio software (tools/make_firmware.py)"
need "$here/build/apps" "the phone apps (tools/make_apps.py)"
need "$here/library/maps" "the street maps"
need "$home/.cargo/bin/cargo" "Rust"
if [ ! -x "$cache/kiwix-pi/kiwix-serve" ]; then
    need "$LIFERAFT_TOOLS/kiwix-tools_linux-aarch64-musl-3.8.2.tar.gz" "the book reader for the Pi"
fi
for tool in aarch64-linux-gnu-gcc mksquashfs unsquashfs sfdisk mkfs.ext4 mkfs.vfat e2fsck losetup python3; do
    command -v "$tool" > /dev/null || { echo "  missing: the program $tool"; missing=yes; }
done
if [ -z "$empty" ] && { [ ! -f "$card/old-card.img" ] || [ "$(tail -n 1 "$card/old-card.txt" 2> /dev/null | tr -d '\r')" != end ]; }; then
    echo "  missing: the copy of the old card"
    echo "           Run \"1 Copy the old card.cmd\" first. For an empty card, use --empty-card."
    missing=yes
fi
free=$(df --output=avail -B1000000000 "$cache" 2> /dev/null | tail -n 1 | tr -d ' ')
room=$(df --output=avail -B1000000000 "$card" 2> /dev/null | tail -n 1 | tr -d ' ')
echo "  free space: ${free:-?} GB in Ubuntu, ${room:-?} GB in the folder \"card\""
[ -z "$missing" ] || { echo "Nothing was changed."; exit 1; }
echo "  all there"
[ -z "$check" ] || exit 0

echo "2 of 5  Building the program for the Pi"
runuser -u "$who" -- env HOME="$home" bash "$here/tools/dev/image/programs.sh"
program=$cache/target/aarch64-unknown-linux-musl/release/liferaft
tool=$cache/target/debug/liferaft
# A build that failed leaves the old program in place, and that would go onto the card.
for made in "$program" "$tool"; do
    [ -x "$made" ] || { echo "The program wasn't built: $made"; exit 1; }
    # The tests aren't part of it, so a change there doesn't build it again.
    newer=$(find "$here/crates" "$here/web" "$here/content" -type f -newer "$made" ! -path '*/tests/*' ! -name tests.rs ! -path '*/examples/*' -print -quit)
    if [ -n "$newer" ]; then
        echo "The program is older than $newer, so the build has failed. No card was made."
        exit 1
    fi
done
runuser -u "$who" -- "$tool" check
if [ ! -x "$cache/kiwix-pi/kiwix-serve" ]; then
    runuser -u "$who" -- mkdir -p "$cache/kiwix-pi"
    runuser -u "$who" -- tar -xzf "$LIFERAFT_TOOLS/kiwix-tools_linux-aarch64-musl-3.8.2.tar.gz" -C "$cache/kiwix-pi" --strip-components=1
fi

echo "3 of 5  The first passwords"
old=()
if [ -z "$empty" ]; then
    python3 "$here/tools/card/check_old_card.py" "$card" "$cache/final-old"
    at=$(mktemp -d)
    loop=$(losetup -f --show -r "$cache/final-old/old-linux.img")
    trap 'umount "$at" 2> /dev/null || true; losetup -d "$loop" 2> /dev/null || true; rmdir "$at" 2> /dev/null || true' EXIT
    mount -t ext4 -o ro,noload "$loop" "$at"
    old=(--from-v1 "$at")
fi
# Passwords from a try without this old card would leave its vault behind.
from=empty
[ -n "$empty" ] || from=$(sed -n 's/^signature //p' "$card/old-card.txt" | head -n 1 | tr -d '\r')
[ "$(cat "$setup/from" 2> /dev/null)" = "$from" ] || fresh=yes
if [ -n "$fresh" ] || [ ! -s "$setup/setup-device.json" ] || [ ! -s "$setup/setup-owner.json" ] || [ ! -s "$card/START HERE.html" ]; then
    (umask 077; mkdir -p "$setup"; rm -f "$setup/vault.kdbx"; "$tool" new-setup --out "$setup" --sheet "$card/START HERE.html" "${old[@]}")
    echo "$from" > "$setup/from"
else
    echo "  the same ones as last time, in \"START HERE.html\""
fi
[ -s "$setup/number" ] || head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$setup/number"

echo "4 of 5  Making the card. This takes a while."
size=()
if [ -z "$empty" ]; then
    bytes=$(sed -n 's/^size \([0-9]*\).*/\1/p' "$card/old-card.txt" | head -n 1)
    [ -z "$bytes" ] || size=(SIZE="$bytes")
fi
[ -z "${SIZE:-}" ] || size=(SIZE="$SIZE")
env "${size[@]}" bash "$here/tools/dev/image/final.sh" "$setup" "$(cat "$setup/number")" system boot data disk

echo "5 of 5  Packing it for the program that writes it"
env "${size[@]}" TO="$card" bash "$here/tools/dev/image/final.sh" "$setup" "$(cat "$setup/number")" pack
[ -s "$card/new-card.txt" ] && [ -s "$card/new-card.data" ] || { echo "The files for the card are missing."; exit 1; }
echo
echo "The new card is ready. Next: open \"START HERE.html\" in the folder \"card\" and print it, then run \"2 Write the new card.cmd\"."
