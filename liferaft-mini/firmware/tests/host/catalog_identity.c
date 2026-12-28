/* Host-only contract of the actual public catalog writer and package state predicate.
   No I/O, cryptography, devices or owner records are required for serialization. */
#include "lr_app.c"
#include <assert.h>

const char LR_CONTENT_VERSION[] = "0.1.0";
const char LR_CONTENT_DATE[] = "2026-12-24";
const lr_asset LR_ASSETS[1] = {{0}};
const int LR_ASSET_COUNT = 0;
const uint8_t lr_asset_bytes[1] = {0};
const uint8_t LR_PUBLISHER_KEY[65] = {0};
/* ASan registers the app's route table. Any unrelated crypto operation
   accidentally reached by this serialization-only fixture must abort. */
void mbedtls_sha256_free(mbedtls_sha256_context *c) { (void)c; abort(); }
void lr_sha_begin(lr_sha *s) { (void)s; abort(); }
void lr_sha_add(lr_sha *s, const void *data, size_t len) { (void)s; (void)data; (void)len; abort(); }
void lr_sha_end(lr_sha *s, uint8_t out[32]) { (void)s; (void)out; abort(); }
void lr_sha_of(const void *data, size_t len, uint8_t out[32]) { (void)data; (void)len; (void)out; abort(); }
bool lr_slow_hash(const lr_platform *p, const char *secret, const uint8_t *salt, size_t salt_len, uint32_t rounds, uint8_t out[32]) { (void)p; (void)secret; (void)salt; (void)salt_len; (void)rounds; (void)out; abort(); }
bool lr_seal(const uint8_t key[32], const uint8_t nonce[12], const void *plain, size_t len, uint8_t *out) { (void)key; (void)nonce; (void)plain; (void)len; (void)out; abort(); }
bool lr_unseal(const uint8_t key[32], const uint8_t nonce[12], const uint8_t *sealed, size_t len, uint8_t *out) { (void)key; (void)nonce; (void)sealed; (void)len; (void)out; abort(); }
bool lr_signature_ok(const uint8_t key[65], const uint8_t digest[32], const uint8_t *signature, size_t len) { (void)key; (void)digest; (void)signature; (void)len; abort(); }
void lr_random_letters(const lr_platform *p, const char *from, char *out, size_t count) { (void)p; (void)from; (void)out; (void)count; abort(); }
static lr_app app;
static lr_platform platform;

static void fill_package(int i) {
    lr_package *p = &app.packages.list[i];
    lr_approval *a = &app.store.approvals[i];
    snprintf(p->id, sizeof p->id, "example-%02d", i);
    snprintf(p->version, sizeof p->version, "1.0.0");
    snprintf(p->index, sizeof p->index, "index.json");
    p->title = "{\"en\":\"Example package\"}";
    memset(p->manifest_sha, i + 1, sizeof p->manifest_sha);
    snprintf(a->id, sizeof a->id, "example-%02d", i);
    memcpy(a->sha, p->manifest_sha, sizeof a->sha);
    p->verified = true;
}
static void check_catalog(int expected, const bool *shown) {
    lr_answer out = {0};
    answer_catalog(&app, &out);
    finish(&out);
    assert(out.status == 200 && !out.body.failed && out.body.len < out.body.max);
    assert(!strcmp(out.cache, "no-store"));
    lr_token tokens[2048];
    lr_json json;
    assert(lr_json_parse(&json, out.body.data, out.body.len, tokens, 2048));
    int arr = lr_json_get(&json, 0, "packages");
    assert(lr_json_is(&json, arr, LR_J_ARRAY));
    assert(json.tokens[arr].count == expected);
    int item = arr + 1;
    for (int i = 0; i < app.packages.count; i++) {
        lr_package *p = &app.packages.list[i];
        char sha[65], expected_sha[65], id[41];
        lr_hex(expected_sha, p->manifest_sha, 32);
        if (!shown[i]) { assert(!strstr(out.body.data, expected_sha)); continue; }
        assert(lr_json_is(&json, item, LR_J_OBJECT));
        assert(lr_json_string(&json, lr_json_get(&json, item, "id"), id, sizeof id) > 0);
        assert(!strcmp(id, p->id));
        assert(lr_json_string(&json, lr_json_get(&json, item, "manifest_sha256"), sha, sizeof sha) == 64);
        assert(!strcmp(sha, expected_sha));
        item = json.tokens[item].next;
    }
    lr_answer_free(&out);
}
int main(void) {
    platform.version = "0.1.0";
    app.p = &platform;
    app.store.p = &platform;
    app.packages.store = &app.store;
    app.card = LR_CARD_OK;
    app.store.config.power.mode = LR_MODE_EMERGENCY;
    snprintf(app.boot, sizeof app.boot, "12345678");
    app.packages.count = app.store.approval_count = 8;
    bool shown[LR_PACKAGES] = {0};
    for (int i = 0; i < app.packages.count; i++) fill_package(i);
    shown[0] = shown[1] = true;
    app.packages.list[1].signature = LR_SIGNED_VALID;
    app.store.approvals[2].id[0] = 0;  /* no approval */
    app.packages.list[3].verified = false;  /* checking */
    app.packages.list[4].private_class = true;
    app.packages.list[5].damaged = true;
    app.store.approvals[6].sha[0] ^= 1; /* changed */
    app.packages.list[7].incompatible = true;
    check_catalog(2, shown);
    puts("public identities match; private/checking/damaged/changed/incompatible content withheld");
    app.store.config.power.mode = LR_MODE_CRITICAL;
    memset(shown, 0, sizeof shown);
    check_catalog(0, shown);
    puts("critical mode withholds all identities");
    app.store.config.power.mode = LR_MODE_EMERGENCY;
    app.packages.count = app.store.approval_count = LR_PACKAGES;
    for (int i = 0; i < LR_PACKAGES; i++) {
        memset(&app.packages.list[i], 0, sizeof app.packages.list[i]);
        fill_package(i);
        shown[i] = true;
    }
    check_catalog(LR_PACKAGES, shown);
    puts("full 32-package catalog remains complete and parseable");
    return 0;
}
