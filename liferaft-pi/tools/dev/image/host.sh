# Builds the program for this computer and for the Pi, makes the keys and a test setup.
. "$(dirname "$0")/../env.sh"
. "$dev/alone.sh"
set -e
bash "$dev/image/programs.sh"
C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
L=$CARGO_TARGET_DIR/debug/liferaft
"$L" new-key --out keys
T=$C/testcard; mkdir -p "$T"
"$L" new-setup --out "$T/setup" > "$T/secrets.txt"; wc -l "$T/secrets.txt"; ls -la "$T/setup"
K="$LIFERAFT_TOOLS/kiwix-tools_linux-aarch64-musl-3.8.2.tar.gz"
mkdir -p "$C/kiwix-pi"
[ -x "$C/kiwix-pi/kiwix-serve" ] || tar -xzf "$K" -C "$C/kiwix-pi" --strip-components=1
ls -la "$C/kiwix-pi/"
