# Makes the lists of streets and places for the search on the street map, about a minute for each map.
. "$(dirname "$0")/env.sh"
set -e

# The preview uses this folder even when LIFERAFT_LIBRARY points elsewhere.
found=false
for map in library/maps/*.pmtiles; do
    if [ -f "$map" ] && [ ! -L "$map" ]; then
        found=true
        break
    fi
done
if [ "$found" = false ]; then
    echo "No local street map found. Put a compatible .pmtiles file in library/maps and try again." >&2
    exit 1
fi

# Report only this run's counts. Old lists may still be in build/text.
cargo build --offline --release --quiet -p liferaft
"$CARGO_TARGET_DIR/release/liferaft" new-places --maps library/maps --out build/text
