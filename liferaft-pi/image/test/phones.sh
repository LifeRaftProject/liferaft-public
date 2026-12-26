#!/bin/bash
# Pretend phones inside the pretend Pi. Each has a radio of its own and lives
# in a network of its own, so it only reaches the hub over the (pretend) air.
#   phones.sh new NAME PHY
#   phones.sh join NAME SSID [PASSWORD]
#   phones.sh leave NAME
set -u
name=$2
inside() { ip netns exec "$name" "$@"; }
dev() { inside ip -o link | grep -o ' wlan[0-9]*' | head -1 | tr -d ' '; }
case $1 in
new)
    ip netns add "$name"
    iw phy "$3" set netns name "$name" || exit 1
    # Every phone asks its own network for names.
    [ -e /etc/resolv.conf ] || : > /etc/resolv.conf
    mkdir -p "/etc/netns/$name"
    : > "/etc/netns/$name/resolv.conf"
    # The hub's own list has its name in it, which a phone can't know.
    echo "127.0.0.1 localhost" > "/etc/netns/$name/hosts"
    ip -n "$name" link set lo up
    ;;
join)
    ssid=$3 password=${4:-} dev=$(dev)
    ip -n "$name" link set "$dev" up
    if [ -n "$password" ]; then
        printf 'network={\n ssid="%s"\n psk="%s"\n key_mgmt=WPA-PSK\n ieee80211w=1\n scan_ssid=1\n}\n' "$ssid" "$password"
    else
        printf 'network={\n ssid="%s"\n key_mgmt=NONE\n scan_ssid=1\n}\n' "$ssid"
    fi > "/run/$name.conf"
    inside wpa_supplicant -B -q -i "$dev" -c "/run/$name.conf" -P "/run/$name.pid" > "/run/$name.log" 2>&1
    # Slow, when several pretend Pis run at once.
    on=
    for i in $(seq 90); do
        inside iw dev "$dev" link 2>/dev/null | grep -q "^Connected" && on=yes && break
        sleep 0.5
    done
    inside iw dev "$dev" link | head -2
    # Without a network there is nobody to ask for an address. One that comes
    # and goes at first is good enough, because the phone tries again itself.
    [ -n "$on" ] || exit 0
    # The hub hands out the address, like to a real phone.
    cat > /tmp/lease.sh <<'END'
#!/bin/sh
case $1 in bound | renew)
    ip addr flush dev $interface
    ip addr add $ip/24 dev $interface
    for n in $dns; do echo "nameserver $n"; done > /etc/resolv.conf
    echo "address $ip, router ${router:-none}, names ${dns:-none}, page ${opt114:-none}"
    ;;
esac
END
    chmod 755 /tmp/lease.sh
    inside busybox udhcpc -i "$dev" -n -q -t 12 -T 2 -O 114 -s /tmp/lease.sh 2>&1 | tail -3
    ;;
leave)
    kill "$(cat "/run/$name.pid")" 2>/dev/null
    ip -n "$name" addr flush dev "$(dev)"
    ip -n "$name" link set "$(dev)" down
    ;;
esac
