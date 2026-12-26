# Prints what belongs to the source of Life Raft, one name on each line, for "tar -T". Everything else in the folder is
# private or can be made again: keys, card, updates, releases, checkpoints, library, build.
cd "$(dirname "$0")/../.."
for name in .cargo .gitignore Cargo.toml Cargo.lock rustfmt.toml *.md *.cmd content crates docs editions image tools web; do
    [ ! -e "$name" ] || echo "$name"
done
