#!/bin/bash
# Every test that needs no real Raspberry Pi, with the source as it is right now. As root in Ubuntu, for the step that makes
# the card for the pretend Pi. "Run automated tests.cmd" starts it. For a version that somebody will install, use release.sh.
main() {
    set -uo pipefail
    here=$(cd "$(dirname "$0")/../.." && pwd)
    [ "$(id -u)" = 0 ] || { echo "This has to run as root."; exit 1; }
    . "$here/tools/dev/alone.sh"
    export HOME="$LIFERAFT_HOME"
    cache=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
    export EVIDENCE=$cache/evidence/$(date +%Y%m%d-%H%M%S)
    as() { runuser -u "$LIFERAFT_USER" -- env HOME="$LIFERAFT_HOME" "$@"; }
    as mkdir -p "$EVIDENCE"
    bad=0
    as bash "$here/tools/dev/run-tests.sh" quick || bad=1
    echo "Making a card for the pretend Pi"
    if as bash "$here/tools/dev/image/programs.sh" > "$EVIDENCE/build.log" 2>&1 && as bash "$here/tools/dev/image/phone.sh" >> "$EVIDENCE/build.log" 2>&1 &&
        bash "$here/tools/dev/image/newimage.sh" >> "$EVIDENCE/build.log" 2>&1; then
        as bash "$here/tools/dev/run-tests.sh" pi || bad=1
    else
        tail -n 30 "$EVIDENCE/build.log"
        echo "There is no card, so the tests in a pretend Pi didn't run."
        bad=1
    fi
    [ $bad = 0 ] && echo "Every test was good." || echo "Not every test was good."
    exit $bad
}
main "$@"
exit
