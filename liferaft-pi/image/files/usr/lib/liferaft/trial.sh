#!/bin/sh
# The last word on an update. Usually the device part decides whether it stays.
# If that part itself doesn't run, this starts the hub again after a while, and
# the start-up script then leaves the update out.
layer=$(sed -n 's/^layer=//p' /run/liferaft-start)
starts=$(cat /var/lib/liferaft/system/starts 2>/dev/null)
# Zero means that somebody has said that all is well.
if [ -n "$layer" ] && [ "${starts:-0}" != 0 ]; then
    echo "update $layer hasn't got well, so the hub starts again"
    systemctl reboot
fi
