#!/usr/bin/env bash
# Linux host-only package filesystem fault test; uses OpenSSL SHA-256 adapter.
# No ESP-IDF, network, real card or device required.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
components="$(cd "$here/../../components" && pwd)"
out="$(mktemp -d)"
trap 'rm -rf -- "$out"' EXIT
flags=(-std=gnu11 -O1 -g -Wall -Wextra -Werror -Wshadow -Wno-error=format-truncation
       -ffunction-sections -fdata-sections)
if [[ "${LR_PACKAGE_SANITIZERS:-0}" == 1 ]]; then
  flags+=(-fsanitize=address,undefined -fno-sanitize-recover=undefined -fno-omit-frame-pointer)
fi
gcc "${flags[@]}" -I"$here/replace-test-stubs" -I"$components/content" -I"$components/base" \
  -I"$components/security" -I"$components/storage" "$here/package_replacement.c" \
  "$components/content/lr_incoming.c" "$components/content/lr_packages.c" \
  "$components/base/lr_base.c" "$components/base/lr_json.c" \
  -Wl,--gc-sections,--wrap=rename,--wrap=stat,--wrap=unlink -lcrypto -o "$out/package_replacement"
"$out/package_replacement"
