# Fills the data part with the documents, their text and one small archive.
. "$(dirname "$0")/../settings.sh" || exit $?
C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
L=$(cd "$(dirname "$0")/../../.." && pwd)
Z=$C/testzim; mkdir -p "$Z"
[ -s "$Z/wikipedia_en_100_full_2026-11.zim" ] || cp "$LIFERAFT_ARCHIVES/wikipedia_en_100_full_2026-11.zim" "$Z/"
exec bash "$(dirname "$0")/system.sh" "$@" --library "documents=$LIFERAFT_DOCUMENTS" --library "text=$L/build/text" --library "archives=$Z"
