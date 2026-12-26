#!/bin/bash
# Makes a version of Life Raft for the Pi that is in use, and tests it. As root in Ubuntu. "Build Pi update.cmd" starts it.
#
#     tools/dev/release.sh [STEP...]
#
#   freeze   keeps a copy of the source in releases/staging/VERSION. All the other steps look only at that copy
#   quick    layout, common mistakes, all tests of the program, the network rules
#   build    the program, the update for the card that is in use (see card/new-card.txt), a card for the tests, and a card for
#            somebody else, which is searched for private data
#   pi       every test in a pretend Raspberry Pi. "ONLY='air radio'" runs just these, also in the step card
#   card     the update on copies of the card that is in use, a card that takes over the settings of the old version, and the
#            first start of the card for somebody else
#   finish   looks whether all of that was good, signs the record and moves the release to releases/VERSION
#
# Without a STEP it does all of them, which takes an hour or more. A step can be done again on its own. The version number
# is the one in Cargo.toml, and it must never have been used (see RELEASES.md).
#
# It has a work folder of its own, so the project can be changed meanwhile. It never touches a real Pi, a radio or a card,
# and it changes nothing in the folder "card".
main() {
    set -euo pipefail
    real=$(cd "$(dirname "$0")/../.." && pwd)
    [ "$(id -u)" = 0 ] || { echo "This has to run as root."; exit 1; }
    . "$real/tools/dev/settings.sh" || exit $?
    everyday=$LIFERAFT_HOME/.cache/liferaft
    export LIFERAFT_CACHE=$everyday/staging HOME="$LIFERAFT_HOME"
    as() { runuser -u "$LIFERAFT_USER" -- env HOME="$LIFERAFT_HOME" "$@"; }
    as mkdir -p "$LIFERAFT_CACHE" "$everyday/pios" "$everyday/testzim"
    # Large things that never change.
    for name in pios testzim; do [ -e "$LIFERAFT_CACHE/$name" ] || as ln -s "$everyday/$name" "$LIFERAFT_CACHE/$name"; done
    . "$real/tools/dev/alone.sh"

    source=$LIFERAFT_CACHE/source
    version=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' "$real/Cargo.toml")
    stage=$real/releases/staging/$version
    [ $# -gt 0 ] || set -- freeze quick build pi card finish
    for step in "$@"; do
        case $step in freeze | quick | build | pi | card | finish) ;; *) echo "What is $step?"; exit 2 ;; esac
    done
    [ "$1" = freeze ] || same_source
    for step in "$@"; do
        echo "$(date +%H:%M)  $version: $step"
        "$step"
    done
    echo "$(date +%H:%M)  $version: done"
}

freeze() {
    as python3 "$real/tools/release.py" number "$version"
    grep -qx "## $version" "$real/CHANGES.md" || { echo "CHANGES.md says nothing about $version."; exit 1; }
    if [ -e "$stage" ]; then
        # An earlier try. It may still be interesting.
        mkdir -p "$real/releases/staging/older"
        mv "$stage" "$real/releases/staging/older/$version-$(date +%Y%m%d-%H%M%S)"
    fi
    mkdir -p "$stage/evidence"
    bash "$real/tools/dev/source.sh" | tar -C "$real" --exclude=__pycache__ --sort=name --owner=0 --group=0 -czf "$stage/source.tgz" -T -
    # Everything gets today's time, so that nothing of an earlier try counts as built.
    rm -rf --one-file-system "$source"
    as mkdir -p "$source"
    as tar -xzmf "$stage/source.tgz" -C "$source"
    for folder in keys build library card; do as ln -s "$real/$folder" "$source/$folder"; done
    sha256sum "$stage/source.tgz" | cut -c1-64 | as tee "$LIFERAFT_CACHE/source.sum"
    same_source
}

# The copy that is built and tested has to be the one that is kept.
same_source() {
    [ -f "$stage/source.tgz" ] || { echo "There is no $stage/source.tgz. Begin with the step freeze."; exit 1; }
    LIFERAFT_OF=$(sha256sum "$stage/source.tgz" | cut -c1-64)
    [ "$(cat "$LIFERAFT_CACHE/source.sum")" = "$LIFERAFT_OF" ] || { echo "Another version was unpacked since. Begin with the step freeze."; exit 1; }
    export LIFERAFT_OF EVIDENCE=$stage/evidence
}

quick() { as bash "$source/tools/dev/run-tests.sh" quick; }

build() {
    local base old update=$LIFERAFT_CACHE/life-raft-$version.liferaft program=$LIFERAFT_CACHE/target/aarch64-unknown-linux-musl/release/liferaft
    base=$(sed -n 's/^system //p' "$real/card/new-card.txt" | tr -d '\r')
    old=$real/card/system-$base.sqfs
    [ "$(unsquashfs -cat "$old" usr/lib/liferaft/base)" = "$base" ] || { echo "Another system is in $old"; exit 1; }
    as bash "$source/tools/dev/image/host.sh" > "$EVIDENCE/build-program.log" 2>&1 || { tail -n 30 "$EVIDENCE/build-program.log"; exit 1; }
    as bash "$source/tools/dev/image/phone.sh" > "$EVIDENCE/build-phone.log" 2>&1 || { tail -n 30 "$EVIDENCE/build-phone.log"; exit 1; }
    # The finished program must not tell where it was made.
    if grep -qaE '/home/[a-z]|/mnt/c/|C:\\Users' "$program"; then
        echo "The program names folders of this computer:"
        strings "$program" | grep -E '/home/[a-z]|/mnt/c/|C:\\Users' | sort | uniq -c | sort -rn | head
        exit 1
    fi
    bash "$source/tools/dev/image/update.sh" "$old" "$update" > "$EVIDENCE/build-update.log" 2>&1 || { tail -n 30 "$EVIDENCE/build-update.log"; exit 1; }
    cp "$update" "${update%.liferaft}.sums" "$stage/"
    "$LIFERAFT_CACHE/target/debug/liferaft" check > "$LIFERAFT_CACHE/check.txt"
    python3 - "$stage/built.json" "$LIFERAFT_OF" "$base" "$program" "$LIFERAFT_CACHE/check.txt" <<'END'
import datetime, hashlib, json, pathlib, sys
to, source, base, program, check = sys.argv[1:]
said = dict(line.split(" ", 1) for line in pathlib.Path(check).read_text().splitlines()[1:])
program = pathlib.Path(program).read_bytes()
json.dump({
    "source_sha256": source,
    "built": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
    "card_system": base,
    # Every card with this system can take it, whatever runs on it now. This is the first version that was given out for it.
    "minimum_prior_version": "2.0.0-beta.1",
    "content_version": said["content"],
    "program": {"target": "aarch64-unknown-linux-musl", "bytes": len(program), "sha256": hashlib.sha256(program).hexdigest()},
}, open(to, "w"), indent=1)
END
    bash "$source/tools/dev/image/newimage.sh" > "$EVIDENCE/build-test-card.log" 2>&1 || { tail -n 30 "$EVIDENCE/build-test-card.log"; exit 1; }
    bash "$source/tools/dev/image/moved.sh" > "$EVIDENCE/build-moved-card.log" 2>&1 || { tail -n 30 "$EVIDENCE/build-moved-card.log"; exit 1; }
    # A card for somebody else, from the same source. It has a work folder of its own.
    env -u LIFERAFT_CACHE -u LIFERAFT_ALONE bash "$source/tools/dev/image/gift.sh" > "$EVIDENCE/build-gift-card.log" 2>&1 || { tail -n 30 "$EVIDENCE/build-gift-card.log"; exit 1; }
    ls -la "$stage"
}

pi() {
    # The card was made as root, and the tests run as the usual user.
    install -d -o "$LIFERAFT_USER" -g "$(id -gn "$LIFERAFT_USER")" "$LIFERAFT_CACHE/image/tests"
    as bash "$source/tools/dev/run-tests.sh" pi ${ONLY:-}
}

card() {
    # The program that puts a file into a pretend card can't read a path with a space in it, so the tests get the same file
    # in the work folder.
    local end now update=$LIFERAFT_CACHE/life-raft-$version
    for end in liferaft sums; do cmp "$stage/life-raft-$version.$end" "$update.$end"; done
    # What the Pi in use runs now, as RELEASES.md says. That can be older than the newest finished version.
    now=life-raft-$(sed -n 's/^| \([^ |]*\) | Installed on the Pi .*/\1/p' "$real/RELEASES.md" | tail -n 1)
    [ -d "$real/releases/${now#life-raft-}" ] || { echo "RELEASES.md doesn't say which finished version the Pi runs."; exit 1; }
    for end in liferaft sums; do cp "$real/releases/${now#life-raft-}/$now.$end" "$LIFERAFT_CACHE/before.$end"; done
    echo "$now, as the version before" > "$EVIDENCE/version-before.txt"
    # One of them needs a card with the very system of the one that is in use, but with passwords that a test may know.
    # They lie next to it, because every new card for tests gets new ones.
    if [ ! -e "$everyday/likefinal/secrets.txt" ]; then
        env -u LIFERAFT_CACHE -u LIFERAFT_ALONE bash "$source/tools/dev/image/likefinal.sh" > "$EVIDENCE/build-card-like-yours.log" 2>&1 \
            || { tail -n 30 "$EVIDENCE/build-card-like-yours.log"; exit 1; }
    fi
    as bash "$source/tools/dev/run-tests.sh" card "$update.liferaft" ${ONLY:-}
}

finish() { as python3 "$real/tools/release.py" finish "$version"; }

main "$@"
exit
