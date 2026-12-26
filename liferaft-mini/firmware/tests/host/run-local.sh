#!/bin/bash
set -euo pipefail
src=$(pwd -P)
out="$HOME/liferaft-mini-build/host"
gen="$(. <(sed 's/\r$//' tools/env.sh); lr_build_folder)/mini/generated/pretend-mini"
test -f "$gen/lr_board.h"
exec 9>"$HOME/liferaft-mini-build/build.lock"
flock -n 9 || exit 75
bash tests/host/build.sh "$src" "$gen" "$out"
card=$(mktemp -d "$out/test-card.XXXXXX")
"$out/unit_tests" "$card" 60
