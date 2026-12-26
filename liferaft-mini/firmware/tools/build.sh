#!/bin/bash
# Builds the firmware in WSL.   build.sh classic|classic-emulator|device|emulator GENERATED_FOLDER SIGNING_KEY OUT_FOLDER
# One build at a time: a lock stops a second one. Signs the program with a key from outside this repository.
set -euo pipefail
KIND=$1 GEN=$(realpath "$2") KEY=$(realpath "$3") OUT=$4
HERE=${LR_FIRMWARE:-$(cd "$(dirname "$0")/.." && pwd)}
. <(sed 's/\r$//' "$HERE/tools/env.sh")
TARGET=esp32s3
BOARD=xiao-esp32s3-sense
case $KIND in
  classic|classic-emulator) TARGET=esp32; BOARD=esp32-classic-4mb;;
  device|emulator) ;;
  *) echo "classic, classic-emulator, device or emulator" >&2; exit 2;; esac
grep -Fqx "#define LR_BOARD_ID \"$BOARD\"" "$GEN/lr_board.h" || { echo "Wrong board profile" >&2; exit 2; }
mkdir -p "$LRB"
exec 9>"$LRB/build.lock"
flock -n 9 || { echo "Another build is running." >&2; exit 75; }
W="$LRB/work/$KIND"
mkdir -p "$W/src"
rsync -rc --delete --exclude tests "$HERE/" "$W/src/"
rsync -rc --delete "$GEN/" "$W/generated/"
find "$W/src" -type f \( -name '*.[ch]' -o -name '*.txt' -o -name '*.csv' -o -name 'sdkconfig.*' -o -name '*.projbuild' \) -exec sed -i 's/\r$//' {} +
cd "$W/src"
DEFAULTS=sdkconfig.defaults
if [ "$TARGET" = esp32 ]; then
  # Retain common protections and network limits without importing the S3 flash or RAM configuration.
  sed -E '/^CONFIG_(IDF_TARGET|ESPTOOLPY_FLASH|SPIRAM|FATFS_ALLOC_PREFER_EXTRAM|PARTITION_TABLE_CUSTOM_FILENAME)/d' sdkconfig.defaults > sdkconfig.common
  DEFAULTS=sdkconfig.common
fi
IDF=(python "$IDF_PATH/tools/idf.py" -B "$W/build" "-DSDKCONFIG=$W/sdkconfig" "-DSDKCONFIG_DEFAULTS=$DEFAULTS;sdkconfig.$KIND" "-DLR_GENERATED=$W/generated")
SUM=$(cat "$DEFAULTS" "sdkconfig.$KIND" main/Kconfig.projbuild | sha256sum)
if [ "$(cat "$W/config.sum" 2>/dev/null)" != "$SUM" ]; then rm -rf "$W/sdkconfig" "$W/build"; "${IDF[@]}" set-target "$TARGET"; echo "$SUM" > "$W/config.sum"; fi
"${IDF[@]}" build
# The mark that says which board the file is for, and that it isn't the emulator's. The update check and the installer rely on it.
python - "$W/build/liferaft-mini.bin" "$W/generated/lr_board.h" "$KIND" <<'PY'
import re, sys
data = open(sys.argv[1], "rb").read(400); board = re.search(r'LR_BOARD_ID "(.*)"', open(sys.argv[2]).read()).group(1)
assert data[288:292] == b"LRB1" and data[292:332].split(b"\0")[0].decode() == board, "the board mark is missing"
assert data[332] == sys.argv[3].endswith("emulator"), "the mark for tests is wrong"
PY
rm -rf "$W/out" && mkdir -p "$W/out"
cp "$W/build/bootloader/bootloader.bin" "$W/build/partition_table/partition-table.bin" "$W/build/ota_data_initial.bin" "$W/build/flasher_args.json" "$W/sdkconfig" "$W/out/"
if [ "$KIND" = classic ]; then
  for setting in CONFIG_ESP32_REV_MIN_3=y CONFIG_SECURE_SIGNED_APPS_RSA_SCHEME=y CONFIG_SECURE_SIGNED_ON_UPDATE_NO_SECURE_BOOT=y CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y; do
    grep -Fxq "$setting" "$W/sdkconfig" || { echo "Missing $setting" >&2; exit 1; }
  done
fi
espsecure.py sign_data --version 2 --keyfile "$KEY" --output "$W/out/liferaft-mini.bin" "$W/build/liferaft-mini.bin"
espsecure.py verify_signature --version 2 --keyfile "$KEY" "$W/out/liferaft-mini.bin"
"xtensa-$TARGET-elf-size" -A "$W/build/liferaft-mini.elf" > "$W/out/size.txt"
if [ "$KIND" = classic ]; then
  test "$(stat -c %s "$W/out/liferaft-mini.bin")" -le $((0x1d0000)) || { echo "Signed app exceeds classic slot" >&2; exit 1; }
fi
mkdir -p "$OUT" && cp "$W/out/"* "$OUT/"
ls -l "$OUT"
