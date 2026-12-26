# Makes the lists of streets and places for the search on the street map, about a minute for each map.
. "$(dirname "$0")/env.sh"
cargo build --offline --release -p liferaft 2>&1 | grep -E "^(warning|error)" -A 12
out=build/text
time "$CARGO_TARGET_DIR/release/liferaft" new-places --maps library/maps --out "$out"
ls -la $out/map-*; cat $out/map-*.txt | cut -f3 | sort | uniq -c | sort -rn | head -40
