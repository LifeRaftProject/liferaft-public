/* mbedTLS behind a few calls. The tests on a computer compile the same mbedTLS source. */
#pragma once
#include "lr_base.h"
#include "mbedtls/sha256.h"

typedef mbedtls_sha256_context lr_sha;
void lr_sha_begin(lr_sha *s);
void lr_sha_add(lr_sha *s, const void *data, size_t len);
void lr_sha_end(lr_sha *s, uint8_t out[32]);
void lr_sha_of(const void *data, size_t len, uint8_t out[32]);

/* PBKDF2-HMAC-SHA256, 32 bytes. Calls the platform's yield now and then. */
bool lr_slow_hash(const lr_platform *p, const char *secret, const uint8_t *salt, size_t salt_len, uint32_t rounds, uint8_t out[32]);

/* AES-256-GCM. The sealed text ends with a 16 byte tag. */
bool lr_seal(const uint8_t key[32], const uint8_t nonce[12], const void *plain, size_t len, uint8_t *out);
bool lr_unseal(const uint8_t key[32], const uint8_t nonce[12], const uint8_t *sealed, size_t len, uint8_t *out); /* len with tag */

/* ECDSA P-256 over SHA-256. Public key as 65 bytes, signature in DER. */
bool lr_signature_ok(const uint8_t key[65], const uint8_t digest[32], const uint8_t *signature, size_t len);

/* Letters picked without a bias. out needs count + 1 bytes. */
void lr_random_letters(const lr_platform *p, const char *from, char *out, size_t count);
