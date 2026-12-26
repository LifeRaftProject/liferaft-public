# Tests the program, with pretend Wi-Fi and pretend radios. Ends with the exit status of the tests.
. "$(dirname "$0")/env.sh"
cargo test --offline -p liferaft "$@" 2>&1 | quiet | { grep -v '\.\.\. ok$' || true; } | cut -c1-400 | sed -n "1,${LINES_MAX:-90}p"
