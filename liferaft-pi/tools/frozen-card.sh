#!/bin/bash
# Makes the new card from a tested copy of the project, so that nothing that is
# being changed in the folder meanwhile gets onto it. As root in Ubuntu.
# "Make the new card.cmd" starts it. The copy is card/tested-source.tgz, which
# is the source.tgz of a finished release (see RELEASES.md).
#
# The folder "card" holds the files of one card. Every update for that card is
# made against them. So when somebody has written that card, this refuses.
#
#     tools/frozen-card.sh [--test] [words for make-card.sh]
#
#   --test   afterwards also starts the system in a pretend Pi and uses it
#            like people would. That takes about 45 minutes more.
#
# Everything it says also goes into card/build-log.txt. No password is in there.
set -euo pipefail
real=$(cd "$(dirname "$0")/.." && pwd)
. "$real/tools/dev/settings.sh" || exit $?
who=$LIFERAFT_USER
home=$(getent passwd "$who" | cut -d: -f6)
cache=$home/.cache/liferaft
packed=$real/card/tested-source.tgz
[ "$(id -u)" = 0 ] || { echo "This has to run as root."; exit 1; }
if [ -e "$real/card/written.txt" ]; then
    echo "The card with the files in the folder \"card\" is in use: $(head -n 1 "$real/card/written.txt" | tr -d '\r')"
    echo "Updates are made against these files, so they have to stay, and no other card was made."
    echo "To bring this Pi up to date, use \"Build Pi update.cmd\"."
    exit 1
fi
[ -f "$packed" ] || { echo "There is no tested copy: $packed"; exit 1; }
test='' words=()
for word in "$@"; do
    if [ "$word" = --test ]; then test=yes; else words+=("$word"); fi
done

. "$real/tools/dev/alone.sh"
exec > >(tee "$real/card/build-log.txt") 2>&1
ended() {
    if [ "$1" = 0 ]; then echo "RESULT: done $(date +%H:%M)"; else echo "RESULT: stopped with $1 $(date +%H:%M)"; fi
    sleep 1
}
trap 'ended $?' EXIT
echo "Started $(date '+%Y-%m-%d %H:%M'), source $(sha256sum "$packed" | cut -c1-12)"

# A new folder every time, so nothing has to be erased.
source=$cache/tested/$(date +%Y%m%d-%H%M%S)
runuser -u "$who" -- mkdir -p "$source"
runuser -u "$who" -- tar xzf "$packed" -C "$source"
for folder in keys build library card; do ln -s "$real/$folder" "$source/$folder"; done

# Without the old card's copy it is only a trial. The writer refuses the old
# card then, so nothing can be lost.
if [ ! -f "$real/card/old-card.img" ] && [[ " ${words[*]-} " != *" --empty-card "* ]]; then
    echo "NOTE: the old card isn't copied yet, so its passwords and vault aren't on this one. Run this again after \"1 Copy the old card.cmd\"."
    words+=(--empty-card)
fi
bash "$source/tools/make-card.sh" "${words[@]}"

if [ -n "$test" ]; then
    echo "Testing in a pretend Pi"
    as() { runuser -u "$who" -- env HOME="$home" "$@"; }
    as bash "$source/tools/dev/image/host.sh" > /dev/null
    as bash "$source/tools/dev/image/phone.sh" | tail -n 1
    bash "$source/tools/dev/image/newimage.sh"
    as python3 "$source/image/test/try_image.py" all
fi
