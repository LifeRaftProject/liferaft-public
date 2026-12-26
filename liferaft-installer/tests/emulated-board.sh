#!/bin/bash
# Emulated original ESP32 in download mode, serial on TCP.  emulated-board.sh PORT SECONDS
. <(sed 's/\r$//' "$(dirname "$0")/../../liferaft-mini/firmware/tools/env.sh")
W=$LRB/dlmode; mkdir -p $W; [ -f $W/flash.bin ] || head -c 4194304 /dev/urandom > $W/flash.bin
head -c 124 /dev/zero > "$W/efuse.bin"; printf '\x80' | dd of="$W/efuse.bin" bs=1 seek=13 conv=notrunc status=none; printf '\x10' | dd of="$W/efuse.bin" bs=1 seek=22 conv=notrunc status=none
exec timeout $2 qemu-system-xtensa -nographic -monitor tcp:127.0.0.1:$(($1+1)),server,nowait -machine esp32 -drive file=$W/flash.bin,if=mtd,format=raw -drive file=$W/efuse.bin,if=none,format=raw,id=efuse -global driver=nvram.esp32.efuse,property=drive,value=efuse -global driver=timer.esp32.timg,property=wdt_disable,value=true -global driver=esp32.gpio,property=strap_mode,value=0x0f -serial tcp:127.0.0.1:$1,server,nowait
