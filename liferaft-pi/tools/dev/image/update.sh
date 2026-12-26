# update.sh OLD.sqfs OUT.liferaft [NEWS]   Makes an update for the card whose system is in OLD.sqfs. As root, after programs.sh.
# Without NEWS the update says what CHANGES.md says about its version.
# With TRY=1 the new system also gets changes of every other kind, for the test "upgrade".
. "$(dirname "$0")/../alone.sh"
set -eo pipefail
old=$1 to=$2 news=$3
C=${LIFERAFT_CACHE:-$LIFERAFT_HOME/.cache/liferaft}
P=$(cd "$(dirname "$0")/../../.." && pwd)
L=$C/target/debug/liferaft
bash "$P/tools/dev/image/restall.sh" system
if [ -n "${TRY:-}" ]; then
    cd "$C/image/tree/usr"
    rm bin/nano; rm -r share/nano
    mkdir -m 2750 share/try; mkdir "share/try/a b"; echo ü > "share/try/a b/ñandú"; chmod 640 "share/try/a b/ñandú"; chgrp -R 970 share/try
    ln -s ../share/try bin/try
    chmod 700 bin/less
    rm bin/zdiff; mkdir bin/zdiff; echo inside > bin/zdiff/file
    cd - > /dev/null
fi
bash "$P/tools/dev/image/system.sh" layer --old "$old"
base=$(unsquashfs -cat "$old" usr/lib/liferaft/base)
version=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' "$P/Cargo.toml")
bash "$P/image/test/files.sh" "$C/image/tree" > "${to%.liferaft}.sums"
"$L" pack-update --layer "$C/image/update.layer" --version "$version" --base "$base" --key "$P/keys/updates.private" ${news:+--news "$news"} --out "$to"
ls -la "$to"
