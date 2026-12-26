#!/bin/bash
# Makes a card for somebody else (tools/gift-card.sh) for the test "gift", and keeps only what the test needs. As root in Ubuntu.
# Nobody gets this card, so a test may know its passwords.
set -euo pipefail
here=$(cd "$(dirname "$0")/../../.." && pwd)
. "$here/tools/dev/settings.sh" || exit $?
gift=$LIFERAFT_HOME/.cache/liferaft/gift
out=$(mktemp -d); trap 'rm -rf --one-file-system "$out"' EXIT
rm -f "$gift/image/secrets.txt"
bash "$here/tools/gift-card.sh" "$out" --zone America/Chicago --size 16
python3 - "$out/Keep in private/START HERE.html" "$gift/image/secrets.txt" <<'END'
import html, pathlib, re, sys
text = html.unescape(pathlib.Path(sys.argv[1]).read_text())
one, two = (re.search(rf"<p>{what}: <code>([^<]+)</code>", text)[1] for what in ("Password", "First password"))
pathlib.Path(sys.argv[2]).write_text(f"wifi: {one}\ndashboard: {two}\n")
END
chown "$LIFERAFT_USER" "$gift/image/secrets.txt"; chmod 600 "$gift/image/secrets.txt"
install -d -o "$LIFERAFT_USER" -g "$(id -gn "$LIFERAFT_USER")" "$gift/image/tests"
