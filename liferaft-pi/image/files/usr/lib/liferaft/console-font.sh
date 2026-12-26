#!/bin/sh
# Letters that can be read from a chair, for the size of the screen that is
# connected right now. A screen can also be plugged in later.
high=$(cut -d, -f2 /sys/class/graphics/fb0/virtual_size 2>/dev/null)
case $high in '' | *[!0-9]*) exit 0 ;; esac
if [ "$high" -ge 900 ]; then
    font=Uni2-TerminusBold32x16
elif [ "$high" -ge 700 ]; then
    font=Uni2-TerminusBold24x12
else
    font=Uni2-TerminusBold16
fi
exec setfont -C /dev/tty1 "/usr/share/consolefonts/$font.psf.gz"
