#!/bin/sh
# Turns the Wi-Fi radios off and on again, together with their drivers and the
# programs that use them. People have seen the Pi's own chip hang until it was
# reset: https://bugs.debian.org/996713
now=$(cut -d. -f1 /proc/uptime)
last=$(cat /run/liferaft-wifi 2>/dev/null)
echo "$now" > /run/liferaft-wifi

# If this was tried a moment ago, the chip's other program gets a turn, until
# the hub starts again. One lets more phones in, the other one is newer.
link=/etc/alternatives/cyfmac43455-sdio.bin
if [ -n "$last" ] && [ $((now - last)) -lt 900 ] && [ -L "$link" ]; then
    case $(readlink "$link") in
        *-minimal.bin) other=standard ;;
        *) other=minimal ;;
    esac
    echo "the Wi-Fi chip gets its $other program"
    ln -sfn "/usr/lib/firmware/cypress/cyfmac43455-sdio-$other.bin" "$link"
fi

systemctl stop NetworkManager.service wpa_supplicant.service
drivers=
while read -r name _; do
    case $(modinfo -F filename "$name" 2>/dev/null) in
        */drivers/net/wireless/*) drivers="$drivers $name" ;;
    esac
done < /proc/modules
echo "Wi-Fi drivers:$drivers"
# Some of them hold on to others, so this takes a few rounds.
for round in 1 2 3; do
    for name in $drivers; do
        modprobe -q -r "$name"
    done
done

# The Pi's own chip sits on a line for memory cards. Without that line it has
# no power. The line of the hub's own memory card is never touched.
for device in /sys/bus/sdio/devices/*; do
    line=$(readlink -f "$device")
    line=${line%/mmc_host/*}
    if [ -L "$line/driver" ] && ! ls -d "$line"/mmc_host/*/*/block > /dev/null 2>&1; then
        driver=$(readlink -f "$line/driver")
        echo "${line##*/}" > "$driver/unbind"
        sleep 1
        echo "${line##*/}" > "$driver/bind"
        break
    fi
done

for name in $drivers; do
    modprobe "$name"
done
for second in 1 2 3 4 5 6 7 8 9 10; do
    ls -d /sys/class/net/*/phy80211 > /dev/null 2>&1 && break
    sleep 1
done
