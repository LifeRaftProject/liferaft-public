#!/bin/bash
# Serialize the actual portable public catalog with the real visibility predicate.
# The SHA header is a type-only host adapter: no cryptographic implementation
# is linked; any accidentally reached crypto operation aborts the fixture.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
C=$(cd "$HERE/../../components" && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/mbedtls"
cat > "$WORK/mbedtls/sha256.h" <<'EOF'
#pragma once
#include <openssl/evp.h>
typedef struct { EVP_MD_CTX *ctx; } mbedtls_sha256_context;
void mbedtls_sha256_free(mbedtls_sha256_context *c);
EOF
FLAGS=(-std=gnu11 -O1 -g -Wall -Wextra -Werror -Wshadow -Wno-error=format-truncation
       -fno-omit-frame-pointer -ffunction-sections -fdata-sections
       -fsanitize=address,undefined -fno-sanitize-recover=undefined
       -I"$WORK")
for d in "$C"/*; do FLAGS+=(-I"$d"); done
CORE=()
shopt -s nullglob
for f in "$C"/{base,resources,security,storage,content,updates,power,buttons,wifi,http}/lr_*.c; do
    [[ "$f" == */lr_crypto.c ]] || CORE+=("$f")
done
gcc "${FLAGS[@]}" -Wl,--gc-sections -no-pie -o "$WORK/catalog_identity" \
    "$HERE/catalog_identity.c" "${CORE[@]}"
"$WORK/catalog_identity"
