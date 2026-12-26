#!/bin/bash
# Tries the firewall and address rules with the real nft and dnsmasq, on a
# pretend network inside this computer. It needs no administrator rights,
# changes nothing outside itself and disappears when it ends.
set -eu
here=$(cd "$(dirname "$0")" && pwd)

if [ "${1:-}" != inside ]; then
    out=$(mktemp -d)
    trap 'rm -r "$out"' EXIT
    (cd "$here/.." && cargo run --quiet --offline -p liferaft-core --example network -- "$out")
    unshare --map-root-user --net --mount --pid --fork --kill-child --mount-proc "$0" inside "$out"
    exit
fi

settings=$2
mount -t tmpfs tmpfs /run
mkdir -p /run/netns /run/liferaft
ip link set lo up
echo 1 > /proc/sys/net/ipv4/ip_forward

# The hub has the owner's radio, the guest radio and a cable to a home network.
join() { # hub-device namespace hub-address other-address
    ip netns add "$2"
    ip link add "$1" type veth peer name eth0 netns "$2"
    ip addr add "$3/24" dev "$1"
    ip link set "$1" up
    ip -n "$2" link set lo up
    ip -n "$2" link set eth0 up
    ip -n "$2" addr add "$4/24" dev eth0
    ip -n "$2" route add default via "$3"
}
join wlan0 owner 192.168.51.1 192.168.51.30
join wlan1 phone 192.168.50.1 192.168.50.30
join eth0 home 10.9.0.1 10.9.0.2
exec python3 -I "$here/test_network.py" "$settings"
