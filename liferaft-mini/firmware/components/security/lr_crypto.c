#include "lr_crypto.h"
#include <string.h>
#include "mbedtls/ecdsa.h"
#include "mbedtls/gcm.h"
#include "mbedtls/md.h"

void lr_sha_begin(lr_sha *s) { mbedtls_sha256_init(s); mbedtls_sha256_starts(s, 0); }
void lr_sha_add(lr_sha *s, const void *data, size_t len) { mbedtls_sha256_update(s, data, len); }
void lr_sha_end(lr_sha *s, uint8_t out[32]) { mbedtls_sha256_finish(s, out); mbedtls_sha256_free(s); }
void lr_sha_of(const void *data, size_t len, uint8_t out[32]) { lr_sha s; lr_sha_begin(&s); lr_sha_add(&s, data, len); lr_sha_end(&s, out); }

bool lr_slow_hash(const lr_platform *p, const char *secret, const uint8_t *salt, size_t salt_len, uint32_t rounds, uint8_t out[32]) {
    static const uint8_t block[4] = { 0, 0, 0, 1 };
    uint8_t u[32];
    mbedtls_md_context_t md;
    mbedtls_md_init(&md);
    bool ok = mbedtls_md_setup(&md, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1) == 0
        && mbedtls_md_hmac_starts(&md, (const unsigned char *)secret, strlen(secret)) == 0
        && mbedtls_md_hmac_update(&md, salt, salt_len) == 0 && mbedtls_md_hmac_update(&md, block, sizeof block) == 0 && mbedtls_md_hmac_finish(&md, u) == 0;
    memcpy(out, u, 32);
    for (uint32_t i = 1; ok && i < rounds; i++) {
        ok = mbedtls_md_hmac_reset(&md) == 0 && mbedtls_md_hmac_update(&md, u, 32) == 0 && mbedtls_md_hmac_finish(&md, u) == 0;
        for (int b = 0; b < 32; b++) out[b] ^= u[b];
        if (i % 4096 == 0 && p->yield) p->yield(p->ctx);
    }
    mbedtls_md_free(&md);
    lr_wipe(u, sizeof u);
    if (!ok) lr_wipe(out, 32);
    return ok;
}
bool lr_seal(const uint8_t key[32], const uint8_t nonce[12], const void *plain, size_t len, uint8_t *out) {
    mbedtls_gcm_context g;
    mbedtls_gcm_init(&g);
    bool ok = mbedtls_gcm_setkey(&g, MBEDTLS_CIPHER_ID_AES, key, 256) == 0
        && mbedtls_gcm_crypt_and_tag(&g, MBEDTLS_GCM_ENCRYPT, len, nonce, 12, NULL, 0, plain, out, 16, out + len) == 0;
    mbedtls_gcm_free(&g);
    return ok;
}
bool lr_unseal(const uint8_t key[32], const uint8_t nonce[12], const uint8_t *sealed, size_t len, uint8_t *out) {
    if (len < 16) return false;
    mbedtls_gcm_context g;
    mbedtls_gcm_init(&g);
    bool ok = mbedtls_gcm_setkey(&g, MBEDTLS_CIPHER_ID_AES, key, 256) == 0
        && mbedtls_gcm_auth_decrypt(&g, len - 16, nonce, 12, NULL, 0, sealed + len - 16, 16, sealed, out) == 0;
    mbedtls_gcm_free(&g);
    return ok;
}
bool lr_signature_ok(const uint8_t key[65], const uint8_t digest[32], const uint8_t *signature, size_t len) {
    mbedtls_ecdsa_context e;
    mbedtls_ecdsa_init(&e);
    bool ok = mbedtls_ecp_group_load(&e.MBEDTLS_PRIVATE(grp), MBEDTLS_ECP_DP_SECP256R1) == 0
        && mbedtls_ecp_point_read_binary(&e.MBEDTLS_PRIVATE(grp), &e.MBEDTLS_PRIVATE(Q), key, 65) == 0
        && mbedtls_ecp_check_pubkey(&e.MBEDTLS_PRIVATE(grp), &e.MBEDTLS_PRIVATE(Q)) == 0
        && mbedtls_ecdsa_read_signature(&e, digest, 32, signature, len) == 0;
    mbedtls_ecdsa_free(&e);
    return ok;
}
void lr_random_letters(const lr_platform *p, const char *from, char *out, size_t count) {
    size_t letters = strlen(from);
    unsigned limit = 256 - 256 % (unsigned)letters;
    for (size_t i = 0; i < count;) { uint8_t b; p->random(p->ctx, &b, 1); if (b < limit) out[i++] = from[b % letters]; }
    out[count] = 0;
}
