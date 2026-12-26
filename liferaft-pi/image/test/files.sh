# files.sh ROOT   Three checksums over everything in ROOT that an update may bring: contents, links, and owners with rights.
# An update's own mark is left out.
cd "$1" || exit 1
listed() { find usr etc/systemd etc/udev etc/modules-load.d etc/sysctl.d etc/nftables.conf "$@" ! -path usr/lib/liferaft/fits | LC_ALL=C sort | tr '\n' '\0'; }
listed -type f | xargs -0 sha256sum | sha256sum
listed -type l | xargs -0 readlink | sha256sum
listed | xargs -0 stat -c '%f %u %g %n' | sha256sum
