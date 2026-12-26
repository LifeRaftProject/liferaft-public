. "$(dirname "$0")/env.sh"
cargo build --offline -p liferaft 2>&1 | tail -1
bin=${CARGO_TARGET_DIR:-$HOME/.cache/liferaft/target}/debug/liferaft
$bin check
echo $$ > ~/.cache/liferaft/preview.pid
exec $bin preview --documents "$LIFERAFT_DOCUMENTS" --archives "$LIFERAFT_ARCHIVES" --text "$PWD/build/text" --state ~/.cache/liferaft/preview --kiwix ~/.cache/liferaft/kiwix/kiwix-serve --firmware "$PWD/build/firmware" --maps "$PWD/library/maps" --apps "$PWD/build/apps" "$@"
