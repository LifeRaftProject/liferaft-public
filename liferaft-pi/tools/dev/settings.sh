# What differs from one computer to another, for the scripts of this project. Sourced by them, and changes nothing by itself.
#
# Your own values go into tools/dev/here.sh, which is never part of a copy that others get. For example:
#     LIFERAFT_USER=pat                        the everyday user of this Ubuntu, for steps that run as root
#     LIFERAFT_LIBRARY=/path/to/library        a folder with "documents", "archives" and "tools"
#     LIFERAFT_ZONE=Europe/Berlin              the time zone of a new card
#     LIFERAFT_COUNTRY=DE                      the country whose Wi-Fi rules a new card follows
#     LIFERAFT_LOGIN=owner                     who may come in through the maintenance door
_settings=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [ -f "$_settings/here.sh" ]; then . "$_settings/here.sh"; fi
# Without a choice: the user who runs this, or the first ordinary user when root does.
if [ -z "${LIFERAFT_USER:-}" ]; then
    if [ "$(id -u)" != 0 ]; then LIFERAFT_USER=$(id -un); else LIFERAFT_USER=$(id -un 1000 2>/dev/null) || { echo "Set LIFERAFT_USER to an existing non-root Ubuntu user." >&2; return 2; }; fi
fi
LIFERAFT_HOME=$(getent passwd "$LIFERAFT_USER" | cut -d: -f6)
[ -n "$LIFERAFT_HOME" ] && [ "$(id -u "$LIFERAFT_USER")" != 0 ] || { echo "LIFERAFT_USER must be an existing non-root user." >&2; return 2; }
: "${LIFERAFT_LIBRARY:=$(cd "$_settings/../.." && pwd)/library}"
: "${LIFERAFT_DOCUMENTS:=$LIFERAFT_LIBRARY/documents}"
: "${LIFERAFT_ARCHIVES:=$LIFERAFT_LIBRARY/archives}"
: "${LIFERAFT_TOOLS:=$LIFERAFT_LIBRARY/tools}"
: "${LIFERAFT_ZONE:=Etc/UTC}"
: "${LIFERAFT_COUNTRY:=}"
: "${LIFERAFT_LOGIN:=raft}"
export LIFERAFT_USER LIFERAFT_HOME LIFERAFT_LIBRARY LIFERAFT_DOCUMENTS LIFERAFT_ARCHIVES LIFERAFT_TOOLS
export LIFERAFT_ZONE LIFERAFT_COUNTRY LIFERAFT_LOGIN
