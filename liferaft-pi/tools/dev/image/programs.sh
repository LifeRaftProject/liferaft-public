# Builds the program for this computer and for the Pi, and nothing else.
. "$(dirname "$0")/../env.sh"
. "$dev/alone.sh"
. "$dev/for-pi.sh"
set -e
cargo build --offline --release --target aarch64-unknown-linux-musl -p liferaft 2>&1 | tail -n 3
cargo build --offline -p liferaft 2>&1 | tail -n 3
