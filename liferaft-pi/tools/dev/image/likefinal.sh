# As root, after final.sh and host.sh: a card with the very system of the card for the real Pi, but with made-up passwords
# and only one small archive. For the test "upgrade" with an update that is meant for the real card:
#   try_image.py upgrade --work ~/.cache/liferaft/likefinal --update FILE.liferaft
. "$(dirname "$0")/../alone.sh"
set -e
C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
L=$(cd "$(dirname "$0")/../../.." && pwd)
mkdir -p "$C/likefinal"
install -d -o "$LIFERAFT_USER" -g "$(id -gn "$LIFERAFT_USER")" "$C/likefinal/tests"
for name in tree system.sqfs built; do ln -sfn "$C/final/$name" "$C/likefinal/$name"; done
cp "$C/testcard/secrets.txt" "$C/likefinal/secrets.txt"
cd "$L/image"
PYTHONDONTWRITEBYTECODE=1 python3 build.py boot data disk --work "$C/likefinal" --base "$C/pios/base.img" --setup "$C/testcard/setup" \
  --zone "$LIFERAFT_ZONE" --country "$LIFERAFT_COUNTRY" \
  --library "documents=$LIFERAFT_DOCUMENTS" --library "text=$L/build/text" --library "firmware=$L/build/firmware" \
  --library "maps=$L/library/maps" --library "apps=$L/build/apps" --library "archives=$C/testzim"
unsquashfs -cat "$C/likefinal/system.sqfs" usr/lib/liferaft/base
