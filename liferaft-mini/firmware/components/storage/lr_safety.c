#include "lr_safety.h"
#include <stdio.h>
#include <string.h>
#include "lr_config.h"

const char *const LR_SAFETY_STATUSES[] = { "ok", "help", NULL };

enum { KIND_ANSWER = 0x4C525301, KIND_RULE = 0x4C525302 };
/* A phone may answer four times in a row, then once every half minute. All phones together: twenty, then every quarter minute. */
enum { BURST = 4, EVERY = 30, ALL_BURST = 20, ALL_EVERY = 15 };

typedef struct { uint32_t seq, time; uint8_t status, name_len; uint16_t note_len; uint8_t token[LR_SAFETY_TOKEN]; } record_head;
#define RECORD_MOST (sizeof(record_head) + LR_SAFETY_NAME_BYTES + LR_SAFETY_NOTE_BYTES)

static const char *key(int i, char out[8]) { snprintf(out, 8, "sf%02u", (unsigned)i % 100u); return out; }
static uint32_t up(const lr_safety *s) { return s->p->uptime(s->p->ctx); }

/* A whole record, into a buffer of RECORD_MOST. False when it is missing or damaged. */
static bool load(const lr_safety *s, int i, uint8_t *raw, record_head *h) {
    char k[8];
    int len = lr_record_read(s->p, key(i, k), KIND_ANSWER, raw, RECORD_MOST);
    if (len < (int)sizeof *h) return false;
    memcpy(h, raw, sizeof *h);
    return h->seq && h->status <= LR_NEEDS_HELP && h->name_len && h->name_len <= LR_SAFETY_NAME_BYTES
        && h->note_len <= LR_SAFETY_NOTE_BYTES && len == (int)(sizeof *h + h->name_len + h->note_len);
}

static void keep(lr_safety *s, int i, const record_head *h) {
    s->heads[i] = (lr_safety_head){ .seq = h->seq, .time = h->time, .status = h->status };
    memcpy(s->heads[i].token, h->token, LR_SAFETY_TOKEN);
}

void lr_safety_open(lr_safety *s, const lr_platform *p) {
    memset(s, 0, sizeof *s);
    s->p = p;
    uint8_t on;
    s->on = lr_record_read(p, "safety", KIND_RULE, &on, 1) != 1 || on == 1;
    uint8_t *raw = lr_alloc(RECORD_MOST);
    uint32_t top = 0;
    for (int i = 0; raw && i < LR_SAFETY; i++) {
        record_head h;
        if (!load(s, i, raw, &h)) continue;
        keep(s, i, &h);
        if (h.seq > top) top = h.seq;
    }
    if (raw) lr_wipe(raw, RECORD_MOST);
    lr_free(raw);
    if (top) s->next = top + 1;
    else { uint32_t v; p->random(p->ctx, (uint8_t *)&v, sizeof v); s->next = 1 + v % 100000u; }
    s->all = (lr_bucket){ 0, p->uptime(p->ctx), ALL_BURST };
}

bool lr_safety_set(lr_safety *s, bool on) {
    uint8_t value = on;
    if (!lr_record_write(s->p, "safety", KIND_RULE, &value, 1)) return false;
    s->on = on;
    return true;
}

static bool expired(const lr_safety_head *h, uint32_t now) {
    return now && h->time && now > h->time && now - h->time >= LR_SAFETY_DAYS * 86400u;
}

int lr_safety_find(const lr_safety *s, uint32_t seq) {
    for (int i = 0; seq && i < LR_SAFETY; i++) if (s->heads[i].seq == seq) return i;
    return -1;
}

int lr_safety_list(const lr_safety *s, uint32_t now, int places[LR_SAFETY]) {
    int n = 0;
    uint32_t below = UINT32_MAX;
    for (;;) {
        int best = -1;
        for (int i = 0; i < LR_SAFETY; i++) {
            const lr_safety_head *h = &s->heads[i];
            if (h->seq && h->seq < below && !expired(h, now) && (best < 0 || h->seq > s->heads[best].seq)) best = i;
        }
        if (best < 0) return n;
        places[n++] = best;
        below = s->heads[best].seq;
    }
}

bool lr_safety_read(const lr_safety *s, int at, char *name, char *note) {
    uint8_t *raw = lr_alloc(RECORD_MOST);
    record_head h;
    bool ok = raw && load(s, at, raw, &h) && h.seq == s->heads[at].seq;
    if (ok) {
        memcpy(name, raw + sizeof h, h.name_len); name[h.name_len] = 0;
        memcpy(note, raw + sizeof h + h.name_len, h.note_len); note[h.note_len] = 0;
    }
    if (raw) lr_wipe(raw, RECORD_MOST);
    lr_free(raw);
    return ok;
}

/* The same phone's last answer, else a free place, else an old one, else the oldest "ok", else the oldest. */
static int room(const lr_safety *s, const uint8_t *token, uint32_t now) {
    for (int i = 0; i < LR_SAFETY; i++) if (s->heads[i].seq && lr_same(s->heads[i].token, token, LR_SAFETY_TOKEN)) return i;
    int best = 0, rank = 9;
    for (int i = 0; i < LR_SAFETY; i++) {
        const lr_safety_head *h = &s->heads[i];
        if (!h->seq) return i;
        int r = expired(h, now) ? 0 : h->status == LR_SAFE ? 1 : 2;
        if (r < rank || (r == rank && h->seq < s->heads[best].seq)) { best = i; rank = r; }
    }
    return best;
}

lr_post_result lr_safety_post(lr_safety *s, uint32_t phone, uint32_t now, const uint8_t *token, uint8_t status, const char *name, const char *note, uint32_t *wait) {
    if (!s->on) return LR_POST_CLOSED;
    size_t name_len = strlen(name), note_len = strlen(note);
    if (status > LR_NEEDS_HELP || !name_len || name_len > LR_SAFETY_NAME_BYTES || note_len > LR_SAFETY_NOTE_BYTES) return LR_POST_NOT_FOUND;
    uint32_t t = up(s);
    lr_bucket *mine = lr_bucket_of(s->posting, phone, t, BURST, EVERY);
    lr_bucket_fill(&s->all, t, ALL_BURST, ALL_EVERY);
    if (!mine->tokens) { *wait = EVERY - (t - mine->stamp) % EVERY; return LR_POST_SLOW; }
    if (!s->all.tokens) { *wait = ALL_EVERY - (t - s->all.stamp) % ALL_EVERY; return LR_POST_SLOW; }
    mine->tokens--; s->all.tokens--;

    int at = room(s, token, now);
    uint8_t *raw = lr_alloc(RECORD_MOST);
    if (!raw) return LR_POST_NOT_STORED;
    record_head h = { .seq = s->next, .time = now, .status = status, .name_len = (uint8_t)name_len, .note_len = (uint16_t)note_len };
    memcpy(h.token, token, LR_SAFETY_TOKEN);
    memcpy(raw, &h, sizeof h);
    memcpy(raw + sizeof h, name, name_len);
    memcpy(raw + sizeof h + name_len, note, note_len);
    char k[8];
    bool ok = lr_record_write(s->p, key(at, k), KIND_ANSWER, raw, sizeof h + name_len + note_len);
    lr_wipe(raw, RECORD_MOST);
    lr_free(raw);
    if (!ok) return LR_POST_NOT_STORED;
    keep(s, at, &h);
    s->next++;
    return LR_POSTED;
}

bool lr_safety_remove(lr_safety *s, int at) {
    char k[8];
    if (!s->p->save(s->p->ctx, key(at, k), NULL, 0)) return false;
    lr_wipe(&s->heads[at], sizeof s->heads[at]);
    return true;
}

bool lr_safety_clear(lr_safety *s) {
    bool ok = true;
    for (int i = 0; i < LR_SAFETY; i++) if (s->heads[i].seq) ok = lr_safety_remove(s, i) && ok;
    return ok;
}

bool lr_safety_tidy(lr_safety *s, uint32_t now) {
    if (!now) return false;
    for (int i = 0; i < LR_SAFETY; i++) {
        const lr_safety_head *h = &s->heads[i];
        if (!h->seq) continue;
        if (expired(h, now)) return lr_safety_remove(s, i);
        if (h->time) continue;
        /* Its days start now. */
        uint8_t *raw = lr_alloc(RECORD_MOST);
        record_head r;
        bool ok = raw && load(s, i, raw, &r);
        if (ok) {
            r.time = now;
            memcpy(raw, &r, sizeof r);
            char k[8];
            ok = lr_record_write(s->p, key(i, k), KIND_ANSWER, raw, sizeof r + r.name_len + r.note_len);
            if (ok) s->heads[i].time = now;
        }
        if (raw) lr_wipe(raw, RECORD_MOST);
        lr_free(raw);
        return ok;
    }
    return false;
}

int lr_safety_count(const lr_safety *s, uint8_t status, uint32_t now) {
    int n = 0;
    for (int i = 0; i < LR_SAFETY; i++) n += s->heads[i].seq && s->heads[i].status == status && !expired(&s->heads[i], now);
    return n;
}
