# As root, after newimage.sh: the card for the test "moved". It has the system of the card for the other tests, the whole
# library, the size of the real card, and the settings of an old card that somebody had used (made up, see oldroot.py).
#   try_image.py moved --work CACHE/moved
. "$(dirname "$0")/../alone.sh"
set -eo pipefail
C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
L=$(cd "$(dirname "$0")/../../.." && pwd)
M=$C/moved
mkdir -p "$M"
install -d -o "$LIFERAFT_USER" -g "$(id -gn "$LIFERAFT_USER")" "$M/tests"
for name in tree system.sqfs built; do ln -sfn "$C/image/$name" "$M/$name"; done
python3 "$L/tools/dev/image/oldroot.py" "$M/old"
rm -rf "$M/setup"
"$C/target/debug/liferaft" new-setup --out "$M/setup" --sheet "$M/old/sheet.html" --from-v1 "$M/old/root"
cp "$M/old/secrets.txt" "$M/old/vault.sha256" "$M/"
cd "$L/image"
PYTHONDONTWRITEBYTECODE=1 python3 build.py boot data disk --work "$M" --zone "$LIFERAFT_ZONE" --country "$LIFERAFT_COUNTRY" --base "$C/pios/base.img" --setup "$M/setup" --size "${SIZE:-127865454592}" \
  --library "documents=$LIFERAFT_DOCUMENTS" --library "text=$L/build/text" --library "firmware=$L/build/firmware" \
  --library "maps=$L/library/maps" --library "apps=$L/build/apps" --library "archives=$LIFERAFT_ARCHIVES"
