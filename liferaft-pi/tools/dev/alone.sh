# One build at a time in one work folder. Two at once would mix up their files, and a test must not get a new program in the
# middle. Source this at the top of a script that builds. Whatever it starts belongs to it and keeps the lock too.
#
# LIFERAFT_CACHE is the work folder. A release has one of its own, so the project can be changed and tried meanwhile.
. "$(dirname "${BASH_SOURCE[0]}")/settings.sh" || exit $?
if [ -z "${LIFERAFT_ALONE:-}" ]; then
    lock=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}/build.lock
    if [ ! -e "$lock" ]; then
        if [ ! -d "${lock%/*}" ]; then
            mkdir -p "${lock%/*}"
            [ "$(id -u)" != 0 ] || chown "$LIFERAFT_USER:" "${lock%/*}"
        fi
        touch "$lock"
        [ "$(id -u)" != 0 ] || chown "$LIFERAFT_USER:" "$lock"
    fi
    exec 9< "$lock"
    if ! flock -n 9; then
        echo "Another build or a test in a pretend Pi is running, so nothing was started. Try again when it has ended."
        exit 75
    fi
    export LIFERAFT_ALONE=$$
fi
