#include "lr_auth.h"
#include <string.h>
#include "lr_crypto.h"

static uint32_t now(const lr_auth *a) { return a->store->p->uptime(a->store->p->ctx); }
void lr_auth_open(lr_auth *a, lr_store *store) {
    memset(a, 0, sizeof *a);
    a->store = store;
    a->wait_until = now(a) + store->tries.wait;
}
bool lr_passphrase_ok(const char *text) {
    size_t n = lr_utf8_count(text);
    if (n < 12 || n > 128) return false;
    char seen[5][5];
    int different = 0;
    for (const char *p = text; *p && different < 5;) {
        char one[5] = { *p++ };
        for (int k = 1; k < 4 && ((unsigned char)*p & 0xC0) == 0x80; k++) one[k] = *p++;
        bool known = false;
        for (int i = 0; i < different; i++) known |= !strcmp(seen[i], one);
        if (!known) memcpy(seen[different++], one, sizeof one);
    }
    return different >= 5;
}

/* About half a second on this device, but never fewer than 60,000 rounds. Measured with the uptime in seconds would be
   too coarse, so the device layer may set a fixed number at compile time after measuring on the board. */
#ifndef LR_PASS_ROUNDS
#define LR_PASS_ROUNDS 60000
#endif
bool lr_auth_set_passphrase(const lr_platform *p, lr_config *c, const char *passphrase) {
    c->pass_rounds = LR_PASS_ROUNDS;
    p->random(p->ctx, c->pass_salt, sizeof c->pass_salt);
    return lr_slow_hash(p, passphrase, c->pass_salt, sizeof c->pass_salt, c->pass_rounds, c->pass_hash);
}
/* 120 random bits, so a fast hash is enough. */
static void code_hash(const uint8_t salt[16], const char *letters, uint8_t out[32]) { lr_sha s; lr_sha_begin(&s); lr_sha_add(&s, salt, 16); lr_sha_add(&s, letters, 24); lr_sha_end(&s, out); }
void lr_auth_new_code(const lr_platform *p, lr_config *c, char out[LR_CODE_LENGTH + 1]) {
    char letters[25];
    lr_random_letters(p, "0123456789ABCDEFGHJKMNPQRSTVWXYZ", letters, 24);
    p->random(p->ctx, c->code_salt, sizeof c->code_salt);
    code_hash(c->code_salt, letters, c->code_hash);
    size_t n = 0;
    for (int i = 0; i < 24; i++) { if (i && i % 4 == 0) out[n++] = '-'; out[n++] = letters[i]; }
    out[n] = 0;
    lr_wipe(letters, sizeof letters);
}
bool lr_auth_waiting(lr_auth *a, uint32_t *wait) { uint32_t t = now(a); *wait = a->wait_until > t ? a->wait_until - t : 0; return *wait > 0; }
lr_auth_result lr_auth_count(lr_auth *a, bool right, uint32_t *wait) {
    *wait = 0;
    if (right) { if (a->store->tries.wrong) { a->store->tries.wrong = 0; a->store->tries.wait = 0; lr_store_tries(a->store); } a->wait_until = 0; return LR_AUTH_OK; }
    uint32_t wrong = ++a->store->tries.wrong;
    if (wrong >= 3) *wait = wrong >= 9 ? 300 : 5u << (wrong - 3);
    a->store->tries.wait = *wait;
    a->wait_until = now(a) + *wait;
    return lr_store_tries(a->store) ? LR_AUTH_WRONG : LR_AUTH_ERROR;
}
lr_auth_result lr_auth_passphrase(lr_auth *a, const char *typed, uint32_t *wait) {
    if (lr_auth_waiting(a, wait)) return LR_AUTH_WAIT;
    const lr_config *c = &a->store->config;
    uint8_t hash[32];
    if (!c->provisioned || c->pass_rounds < 1000 || !lr_slow_hash(a->store->p, typed, c->pass_salt, sizeof c->pass_salt, c->pass_rounds, hash)) return LR_AUTH_ERROR;
    bool right = lr_same(hash, c->pass_hash, 32);
    lr_wipe(hash, sizeof hash);
    return lr_auth_count(a, right, wait);
}
lr_auth_result lr_auth_code(lr_auth *a, const char *typed, uint32_t *wait) {
    if (lr_auth_waiting(a, wait)) return LR_AUTH_WAIT;
    char letters[25] = { 0 };
    size_t n = 0;
    for (; *typed; typed++) {
        char c = *typed >= 'a' && *typed <= 'z' ? (char)(*typed - 32) : *typed;
        if (c == 'O') c = '0';
        if (c == 'I' || c == 'L') c = '1';
        if (!((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z'))) continue;
        if (n < 24) letters[n] = c;
        n++;
    }
    uint8_t hash[32];
    code_hash(a->store->config.code_salt, letters, hash);
    bool right = n == 24 && a->store->config.provisioned && lr_same(hash, a->store->config.code_hash, 32);
    lr_wipe(letters, sizeof letters);
    return lr_auth_count(a, right, wait);
}

static bool alive(const lr_auth *a, const lr_session *s) { uint32_t t = now(a); return s->open && t - s->used <= LR_IDLE_SECONDS && t - s->made <= LR_LONGEST_SECONDS; }
lr_session *lr_session_new(lr_auth *a, char id[65]) {
    lr_session *best = &a->sessions[0];
    for (int i = 0; i < LR_SESSIONS; i++) { lr_session *s = &a->sessions[i]; if (!alive(a, s)) { best = s; break; } if (s->made < best->made) best = s; }
    uint8_t raw[32];
    memset(best, 0, sizeof *best);
    a->store->p->random(a->store->p->ctx, raw, sizeof raw);
    lr_hex(id, raw, sizeof raw);
    lr_sha_of(id, 64, best->id_hash);
    a->store->p->random(a->store->p->ctx, raw, sizeof raw);
    lr_hex(best->token, raw, sizeof raw);
    lr_wipe(raw, sizeof raw);
    best->open = true;
    best->made = best->used = now(a);
    return best;
}
lr_session *lr_session_find(lr_auth *a, const char *cookies) {
    for (const char *p = cookies; p && *p;) {
        while (*p == ' ' || *p == ';') p++;
        size_t len = strcspn(p, ";");
        if (len == 9 + 64 && !memcmp(p, "lr_owner=", 9)) {
            uint8_t hash[32];
            lr_sha_of(p + 9, 64, hash);
            for (int i = 0; i < LR_SESSIONS; i++) if (alive(a, &a->sessions[i]) && lr_same(hash, a->sessions[i].id_hash, 32)) { a->sessions[i].used = now(a); return &a->sessions[i]; }
        }
        p += len;
    }
    return NULL;
}
void lr_session_end(lr_auth *a, const lr_session *keep) { for (int i = 0; i < LR_SESSIONS; i++) if (&a->sessions[i] != keep) lr_wipe(&a->sessions[i], sizeof a->sessions[i]); }
bool lr_session_any(lr_auth *a) { for (int i = 0; i < LR_SESSIONS; i++) if (alive(a, &a->sessions[i])) return true; return false; }
