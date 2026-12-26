#!/bin/bash
# Development builds on a Windows PC, in WSL.   build-here.sh classic|classic-emulator|device|emulator|updates|classic-updates
# "updates" makes the emulator build and the three files that tests/test-emulator.js --updates needs.
# Run tools/prepare.js first when the web pages, the guides or VERSION changed.
set -euo pipefail
export LR_FIRMWARE=$(cd "$(dirname "$0")/.." && pwd)
. <(sed 's/\r$//' "$LR_FIRMWARE/tools/env.sh")
B=$(lr_build_folder) GEN=$B/mini/generated FW=$B/mini/firmware KEY=$B/keys-development/update-signing.pem
[ -f "$KEY" ] || espsecure.py generate_signing_key --version 2 --scheme rsa3072 "$KEY"
one() { mkdir -p "$FW"; bash "$LR_FIRMWARE/tools/build.sh" "$1" "$2" "$KEY" "$FW/$3" > "$LRB/build-$1.log" 2>&1 || { grep -E "error|Error" "$LRB/build-$1.log" | head -30; exit 1; }; echo "$3 built, log in $LRB/build-$1.log"; }
case ${1:-} in
  classic) one classic "$GEN/esp32-classic-4mb" classic ;;
  classic-emulator) one classic-emulator "$GEN/esp32-classic-4mb" classic-emulator ;;
  device|emulator) one "$1" "$GEN/xiao-esp32s3-sense" "$1" ;;
  updates|classic-updates)
    KIND=emulator FROM=xiao-esp32s3-sense TO=updates; [ "$1" = updates ] || { KIND=classic-emulator FROM=esp32-classic-4mb TO=classic-updates; }
    for n in broken next; do rm -rf "${GEN:?}/$n"; cp -r "$GEN/$FROM" "$GEN/$n"; done
    sed -i 's/LR_VERSION ".*"/LR_VERSION "0.1.0-alpha.9001"/; $a #define LR_BROKEN_FOR_TESTS 1' "$GEN/broken/lr_board.h"
    sed -i 's/LR_VERSION ".*"/LR_VERSION "0.1.0-alpha.9002"/' "$GEN/next/lr_board.h"
    one "$KIND" "$GEN/broken" "$TO/broken"
    one "$KIND" "$GEN/next" "$TO/next"
    mkdir -p "$FW/$TO/foreign"; [ -f "$LRB/foreign.pem" ] || espsecure.py generate_signing_key --version 2 --scheme rsa3072 "$LRB/foreign.pem"
    espsecure.py sign_data --version 2 --keyfile "$LRB/foreign.pem" --output "$FW/$TO/foreign/liferaft-mini.bin" "$LRB/work/$KIND/build/liferaft-mini.bin" > /dev/null
    one "$KIND" "$GEN/$FROM" "$KIND" ;;
  *) echo "classic, classic-emulator, device, emulator, updates or classic-updates" >&2; exit 2 ;;
esac
