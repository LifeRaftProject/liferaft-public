# For the scripts in here. A failure inside a pipe is a failure of the whole script.
set -o pipefail
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TERM_COLOR=never
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-${LIFERAFT_CACHE:-$HOME/.cache/liferaft}/target}"
# The folder with these scripts, and then the folder of the project.
dev=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$dev/settings.sh" || exit $?
cd "$dev/../.." || exit
# Leaves out what cargo says about every single part.
quiet() { grep -v -E '^\s+(Compiling|Checking|Downloaded|Fresh)|^$' || true; }
