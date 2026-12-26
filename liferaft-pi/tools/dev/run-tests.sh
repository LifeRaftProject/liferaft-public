#!/bin/bash
# Runs the tests of Life Raft and writes down how each one ended. As the usual user in Ubuntu.
#
#     tools/dev/run-tests.sh quick           layout, common mistakes, all tests of the program, the network rules with the
#                                            real firewall and name service, and the texts. Some minutes
#     tools/dev/run-tests.sh pi [NAME...]    tests in a pretend Raspberry Pi, four at a time. All of them take half an hour.
#                                            tools/dev/image/newimage.sh makes the card for them
#     tools/dev/run-tests.sh card FILE [NAME...]
#                                            the card that is in use: its first start (first), and the update FILE on copies
#                                            of it (beyond, upgrade-real). Then a copy in the state of the Pi that is in use,
#                                            with the update before.liferaft that lies next to FILE (installed). Also a new
#                                            card that takes over the settings of the old version, which
#                                            tools/dev/image/moved.sh makes (moved), and a card for somebody else, which
#                                            tools/dev/image/gift.sh makes (gift). About half an hour
#
# What they say goes to the folder EVIDENCE, or to a new one (see evidence.sh). It ends with 0 only if every test was good.
# Nothing here touches a real Pi, a radio or a card.
main() {
    here=$(cd "$(dirname "$0")/../.." && pwd)
    . "$here/tools/dev/env.sh"
    . "$here/tools/dev/alone.sh"
    set +e
    everyday=$HOME/.cache/liferaft
    cache=${LIFERAFT_CACHE:-$everyday}
    evidence=${EVIDENCE:-$cache/evidence/$(date +%Y%m%d-%H%M%S)}
    mkdir -p "$evidence"
    what=$1; shift
    bad=$(mktemp)
    test_() { bash "$here/tools/dev/evidence.sh" "$evidence" "$@" || echo "$1" >> "$bad"; }
    pretend() { test_ "$1" python3 -u "$here/image/test/try_image.py" "${@:2}"; }
    case $what in
    quick)
        test_ format cargo fmt --all --check
        test_ lint cargo clippy --offline --workspace --all-targets -- -D warnings
        test_ tests cargo test --offline --workspace
        test_ network bash tools/test-network.sh
        test_ content cargo run --quiet --offline -p liferaft -- check
        test_ releases python3 tools/test_release.py
        ;;
    pi)
        [ $# -gt 0 ] || mapfile -t all < <(python3 "$here/image/test/try_image.py" --list all)
        for name in "$@" "${all[@]}"; do
            # Four pretend Pis are what this computer has the memory for.
            while [ "$(jobs -rp | wc -l)" -ge 4 ]; do sleep 1; done
            pretend "pi-$name" "$name" &
        done
        wait
        ;;
    card)
        update=$1; shift
        [ $# -gt 0 ] || set -- installed upgrade-real beyond first moved gift
        for name in "$@"; do
            while [ "$(jobs -rp | wc -l)" -ge 4 ]; do sleep 1; done
            case $name in
            first) pretend pi-first first --work "$everyday/final" & ;;
            beyond) pretend pi-beyond beyond --work "$everyday/final" --update "$update" & ;;
            upgrade-real) pretend pi-upgrade-real upgrade --work "$everyday/likefinal" --update "$update" & ;;
            installed) pretend pi-installed installed --work "$everyday/likefinal" --update "$update" --before "${update%/*}/before.liferaft" & ;;
            gift) pretend pi-gift gift --work "$everyday/gift/image" & ;;
            moved) pretend pi-moved moved --work "$cache/moved" & ;;
            *) echo "What is $name?"; echo "$name" >> "$bad" ;;
            esac
        done
        wait
        ;;
    *)
        sed -n '2,/^main/{/^main/!p}' "$0"; exit 2 ;;
    esac
    many=$(wc -l < "$bad"); rm "$bad"
    echo "$what: $([ "$many" = 0 ] && echo "all good" || echo "$many not good"). What they said is in $evidence"
    [ "$many" = 0 ]
}
main "$@"
exit
