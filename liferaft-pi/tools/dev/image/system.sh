# system.sh STEP... [more for image/build.py]   As root: the steps for the card of the tests, which has made-up passwords.
. "$(dirname "$0")/../alone.sh"
C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
L=$(cd "$(dirname "$0")/../../.." && pwd)
umount /mnt/lrroot 2>/dev/null; losetup -a | head
mkdir -p "$C/image"
cp "$C/testcard/secrets.txt" "$C/image/secrets.txt"
cd "$L/image" || exit
PYTHONDONTWRITEBYTECODE=1 exec python3 build.py "$@" --work "$C/image" --base "$C/pios/base.img" \
  --program "$C/target/aarch64-unknown-linux-musl/release/liferaft" --kiwix "$C/kiwix-pi/kiwix-serve" \
  --key ../keys/updates.key --login "$LIFERAFT_LOGIN" --zone "$LIFERAFT_ZONE" --country "$LIFERAFT_COUNTRY" --setup "$C/testcard/setup"
