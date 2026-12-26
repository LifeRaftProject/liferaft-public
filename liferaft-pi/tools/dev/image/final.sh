# final.sh SETUP SIGNATURE [STEP...]   As root, after host.sh: the card for the real Pi, with all of the library on it.
# SETUP is the folder that "liferaft new-setup" made, SIGNATURE is eight hex digits that no other card has.
# It has a work folder of its own, so the card for the tests stays as it is.
. "$(dirname "$0")/../alone.sh"
set -e
setup=$1 card=$2; shift 2
C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
L=$(cd "$(dirname "$0")/../../.." && pwd)
mkdir -p $C/final
cd "$L/image"
PYTHONDONTWRITEBYTECODE=1 python3 build.py ${*:-system boot data disk} --work $C/final --base $C/pios/base.img \
  --program $C/target/aarch64-unknown-linux-musl/release/liferaft --kiwix $C/kiwix-pi/kiwix-serve \
  --key ../keys/updates.key --login "$LIFERAFT_LOGIN" --zone "$LIFERAFT_ZONE" --country "$LIFERAFT_COUNTRY" --setup "$setup" --card "$card" --size ${SIZE:-127865454592} \
  --library "documents=$LIFERAFT_DOCUMENTS" --library "text=$L/build/text" --library "firmware=$L/build/firmware" \
  --library "maps=$L/library/maps" --library "apps=$L/build/apps" --library "archives=$LIFERAFT_ARCHIVES" ${TO:+--to "$TO"}
