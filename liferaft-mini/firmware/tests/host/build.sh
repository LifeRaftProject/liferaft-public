#!/bin/bash
# Compiles the firmware's portable part for this computer, with memory and arithmetic checks.
#   build.sh FIRMWARE_FOLDER GENERATED_FOLDER OUT_FOLDER
set -euo pipefail
SRC=$1 GEN=$2 OUT=$3
MB=${IDF_PATH:-$HOME/liferaft-mini-build/idf/esp-idf-v5.5.7}/components/mbedtls/mbedtls
mkdir -p "$OUT/mbed" "$OUT/src"
rm -rf "$OUT/src" && mkdir -p "$OUT/src" && cp -r "$SRC/components" "$SRC/tests" "$OUT/src/" && cp -r "$GEN" "$OUT/src/generated"
find "$OUT/src" -name '*.[ch]' -exec sed -i 's/\r$//' {} +
if [ ! -f "$OUT/mbed/libmbed.a" ]; then
  ( cd "$OUT/mbed" && ls "$MB"/library/*.c | xargs -P 8 -n 8 gcc -c -O2 -I"$MB/include" -I"$MB/library" && ar rcs libmbed.a ./*.o )
fi
C="$OUT/src/components"
FLAGS="-std=gnu11 -O1 -g -Wall -Wextra -Werror -Wshadow -Wno-error=format-truncation -fno-omit-frame-pointer -fsanitize=address,undefined -fno-sanitize-recover=undefined -I$MB/include -I$OUT/src/generated"
for d in base security storage content updates power buttons wifi portal http; do FLAGS="$FLAGS -I$C/$d"; done
CORE=$(ls "$C"/{base,security,storage,content,updates,power,buttons,wifi,portal,http}/lr_*.c)
ASSETS="-DLR_ASSET_FILE=\"$OUT/src/generated/lr_assets.bin\""
gcc $FLAGS "$ASSETS" -o "$OUT/pretend_mini" $CORE "$OUT/src/generated/lr_assets_table.c" "$OUT/src/tests/host/pretend_mini.c" "$OUT/mbed/libmbed.a"
if [ -f "$OUT/src/tests/host/unit_tests.c" ]; then gcc $FLAGS "$ASSETS" -o "$OUT/unit_tests" $CORE "$OUT/src/generated/lr_assets_table.c" "$OUT/src/tests/host/unit_tests.c" "$OUT/mbed/libmbed.a"; fi
echo built
