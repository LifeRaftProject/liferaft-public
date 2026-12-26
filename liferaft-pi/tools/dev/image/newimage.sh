# As root: a new card image, and an update that fits it, for the tests.
. "$(dirname "$0")/../alone.sh"
set -eo pipefail
here=$(cd "$(dirname "$0")" && pwd); C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}/image
bash "$here/restall.sh" system boot data disk 2>&1 | tail -n 12
B=$(unsquashfs -cat "$C/system.sqfs" usr/lib/liferaft/base)
echo "base $B"
mkdir -p "$C/kept"; cp "$C/system.sqfs" "$C/kept/$B.sqfs"
ls -t "$C"/kept/*.sqfs | tail -n +3 | xargs -r -d '\n' rm -v
TRY=1 bash "$here/update.sh" "$C/kept/$B.sqfs" "$C/update.liferaft" "A private list of your supplies." 2>&1 | tail -n 5
chown "$LIFERAFT_USER:$(id -gn "$LIFERAFT_USER")" "$C/update.liferaft"; ls -la "$C/update.liferaft" "$C/card.img" "$C/kept"
