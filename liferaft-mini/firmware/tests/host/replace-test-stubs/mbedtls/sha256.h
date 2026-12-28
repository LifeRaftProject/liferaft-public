/* Host-only adapter for the package filesystem fault test. Firmware uses mbedTLS. */
#pragma once
#include <openssl/evp.h>
typedef struct { EVP_MD_CTX *ctx; } mbedtls_sha256_context;
void mbedtls_sha256_free(mbedtls_sha256_context *c);
