#!/bin/bash
# Starts the emulator build in QEMU.   run.sh IMAGE_FOLDER CARD_FOLDER WORK_FOLDER GUEST_PORT OWNER_PORT [keep]
# The serial line is this script's input and output. "keep" continues with the flash memory of the last run.
set -euo pipefail
IMG=$1 CARD=$2 W=$3 G=$4 O=$5
. <(sed 's/\r$//' "$(dirname "$0")/../../tools/env.sh")
mkdir -p "$W"
CHIP=$(sed -n 's/.*"chip" *: *"\([a-z0-9]*\)".*/\1/p' "$IMG/flasher_args.json" | head -1)
if [ "$CHIP" = esp32 ]; then BOOT=0x1000 MEMORY=(); else BOOT=0x0 MEMORY=(-m 8M); fi
if [ "${6:-}" != keep ]; then
  rm -f "$W"/*.bin
  esptool.py --chip "$CHIP" merge_bin --fill-flash-size 8MB --flash_mode dio --flash_size 8MB -o "$W/flash.bin" $BOOT "$IMG/bootloader.bin" 0x8000 "$IMG/partition-table.bin" 0xf000 "$IMG/ota_data_initial.bin" 0x20000 "$IMG/liferaft-mini.bin" >&2
  # A FAT image with wear levelling, which the firmware can write to
  python "$IDF_PATH/components/fatfs/wl_fatfsgen.py" "$CARD" --output_file "$W/card.bin" --partition_size 1048576 --sector_size 4096 --long_name_support >&2
  dd if="$W/card.bin" of="$W/flash.bin" bs=4096 seek=$((0x700000 / 4096)) conv=notrunc status=none
  head -c 1024 /dev/zero > "$W/efuse.bin"
  # The original ESP32 as revision 3, with the same bits as ESP-IDF's own qemu command
  if [ "$CHIP" = esp32 ]; then head -c 124 /dev/zero > "$W/efuse.bin"; printf '\x80' | dd of="$W/efuse.bin" bs=1 seek=13 conv=notrunc status=none; printf '\x10' | dd of="$W/efuse.bin" bs=1 seek=22 conv=notrunc status=none; fi
fi
# LR_CAPTURE=1 records the emulated network in traffic.pcap
EXTRA=(); [ -n "${LR_CAPTURE:-}" ] && EXTRA=(-object "filter-dump,id=traffic,netdev=lo0,file=$W/traffic.pcap")
exec qemu-system-xtensa -nographic -monitor "unix:$W/monitor.sock,server,nowait" -serial stdio -machine "$CHIP" "${MEMORY[@]}" \
  -drive file="$W/flash.bin",if=mtd,format=raw -drive file="$W/efuse.bin",if=none,format=raw,id=efuse -global driver=nvram.$CHIP.efuse,property=drive,value=efuse \
  -global driver=timer.$CHIP.timg,property=wdt_disable,value=true -nic "user,model=open_eth,id=lo0,hostfwd=tcp:127.0.0.1:$G-:80,hostfwd=tcp:127.0.0.1:$O-:81" "${EXTRA[@]}"
