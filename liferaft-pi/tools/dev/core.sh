# Tests the rules. Ends with the exit status of the tests.
. "$(dirname "$0")/env.sh"
cargo test --offline -p liferaft-core "$@" 2>&1 | quiet | tail -n 300
