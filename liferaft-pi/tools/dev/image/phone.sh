# Builds the pretend phone for the pretend Pi.
. "$(dirname "$0")/../env.sh"
. "$dev/alone.sh"
. "$dev/for-pi.sh"
set -e
cargo build --offline --release --target aarch64-unknown-linux-musl -p liferaft --example phone 2>&1 | tail -n 30
ls -la "$CARGO_TARGET_DIR/aarch64-unknown-linux-musl/release/examples/phone"
