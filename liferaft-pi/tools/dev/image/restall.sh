# Everything for the card: also the radio software, the street maps and the phone apps.
L=$(cd "$(dirname "$0")/../../.." && pwd)
exec bash "$(dirname "$0")/restfw.sh" "$@" --library "maps=$L/library/maps" --library "apps=$L/build/apps"
