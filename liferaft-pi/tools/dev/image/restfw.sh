# The same with the radio software.
exec bash "$(dirname "$0")/rest.sh" "$@" --library "firmware=$(cd "$(dirname "$0")/../../.." && pwd)/build/firmware"
