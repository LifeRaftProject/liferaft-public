# Tidies the layout of the code, and fails on common mistakes.
. "$(dirname "$0")/env.sh"
cargo fmt --all || exit
cargo clippy --offline --workspace --all-targets -- -D warnings 2>&1 | quiet | tail -n 90
