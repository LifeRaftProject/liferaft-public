# Tries the firewall, addresses and names with pretend phones. Ends with the exit status of the test.
. "$(dirname "$0")/env.sh"
bash tools/test-network.sh 2>&1 | tail -n 90
