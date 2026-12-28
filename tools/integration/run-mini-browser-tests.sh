#!/usr/bin/env bash
# Strict browser regression against the synthetic Mini; no device or network setup.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
tests=liferaft-mini/frontend/tests

required() {
  if [[ ! -f "$1" || -L "$1" ]]; then
    printf 'Required Mini browser runner is missing or not a regular file: %s\n' "$1" >&2
    exit 1
  fi
}
required "$tests/browser-tests.js"
required "$tests/browser.js"
required "$tests/guest-motion.test.js"
required "liferaft-mini/frontend/tools/build.js"
required "liferaft-mini/frontend/tools/test-device.js"

node --version
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 13)) throw new Error("Node 22.13 or newer is required")'
if ! LR_BROWSER="$(command -v google-chrome)" || [[ ! -x "$LR_BROWSER" ]]; then
  echo 'Required hosted Google Chrome executable is unavailable.' >&2
  exit 1
fi
export LR_BROWSER
"$LR_BROWSER" --version

shopt -s nullglob
focused=("$tests"/guest-*.test.js)
if (( ${#focused[@]} == 0 )); then
  echo 'No focused Mini guest tests found.' >&2
  exit 1
fi
for suite in "${focused[@]}"; do required "$suite"; done

failed=0
run() {
  printf '\nMini regression: %s\n' "$*"
  if "$@"; then
    return 0
  else
    printf 'Mini regression failed: %s\n' "$*" >&2
    failed=1
  fi
}
# Keep the original browser suite mandatory; do not replace it with focused tests.
run node "$tests/browser-tests.js"
# Each focused suite gets its own process, browser and synthetic device.
for suite in "${focused[@]}"; do
  run node --test --test-concurrency=1 "$suite"
done
# The request timeout/recovery runner exists from the respective feature onward.
# Report absence on earlier source revisions; never silently omit a present runner.
if [[ -e "$tests/test-client-recovery.js" || -L "$tests/test-client-recovery.js" ]]; then
  required "$tests/test-client-recovery.js"
  run node "$tests/test-client-recovery.js"
else
  echo 'Client recovery runner is not present on this source revision.'
fi
if (( failed )); then
  echo 'One or more Mini browser regression suites failed.' >&2
  exit 1
fi
echo 'All required and discovered Mini browser regression suites passed.'
