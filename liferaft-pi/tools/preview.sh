#!/bin/bash
# Opens Life Raft 2 on this computer, with pretend Wi-Fi. "Try Life Raft 2.cmd"
# starts it from Windows. The library is only read, and nothing on the
# Raspberry Pi changes. Your choices in the preview are kept for next time.
#
#     tools/preview.sh [--no-browser] [--radios 1|2]
set -eu
cd "$(dirname "$0")/.."
. tools/dev/settings.sh || exit $?
work=$HOME/.cache/liferaft
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="$work/target"

browser=yes
if [ "${1:-}" = --no-browser ]; then browser=; shift; fi

if [ ! -d "$LIFERAFT_DOCUMENTS" ]; then
    echo "The library folder is missing: $LIFERAFT_DOCUMENTS"
    echo "Make it with: mkdir -p \"$LIFERAFT_DOCUMENTS\" (it may be empty)"
    exit 1
fi
if curl -s -o /dev/null --max-time 1 http://127.0.0.1:8090/; then
    echo "The preview is already open. Go to http://localhost:8090"
    exit 1
fi

echo "Getting Life Raft 2 ready. The first time takes about a minute."
( . tools/dev/alone.sh; cargo build --offline --quiet -p liferaft )

# The Wikipedia reader comes from the copy you already saved. Without one, the preview opens no Kiwix books.
reader=$work/kiwix/kiwix-serve
if [ ! -x "$reader" ] && compgen -G "$LIFERAFT_TOOLS/kiwix-tools_linux-x86_64-*.tar.gz" > /dev/null; then
    mkdir -p "$work/kiwix"
    tar xzf "$LIFERAFT_TOOLS"/kiwix-tools_linux-x86_64-*.tar.gz -C "$work/kiwix" --strip-components=1 --wildcards '*/kiwix-serve'
fi

if [ -n "$browser" ]; then
    (
        until curl -s -o /dev/null --max-time 1 http://127.0.0.1:8090/en/; do sleep .5; done
        cmd.exe /c start http://localhost:8090/ 2>/dev/null
        cmd.exe /c start http://localhost:8443/ 2>/dev/null
    ) &
fi

first=()
[ -d "$work/try" ] || first=(--share-all)
# Pretend radios on USB, with the real software for them.
[ -d build/firmware ] && first+=(--firmware build/firmware)
[ -d library/maps ] && first+=(--maps library/maps)
[ -d build/apps ] && first+=(--apps build/apps)
[ -x "$reader" ] && first+=(--kiwix "$reader")
exec "$work/target/debug/liferaft" preview \
    --documents "$LIFERAFT_DOCUMENTS" --archives "$LIFERAFT_ARCHIVES" --text build/text \
    --state "$work/try" "${first[@]}" "$@"
