#include "lr_messages.h"
#include <stdio.h>
#include <string.h>
#include "lr_config.h"

const char *const LR_BOARD_MODES[] = { "off", "read_only", "on", NULL };
const char *const LR_MESSAGE_STATES[] = { "visible", "waiting", "hidden", NULL };
const char *const LR_CATEGORIES[] = { "general", "information", "supplies", "looking_for", "help", "safety", "community", NULL };

enum { KIND_MESSAGE = 0x4C524D01, KIND_RULES = 0x4C524201, CATEGORIES = 7 };
/* A phone may post four in a row, then one every half minute. All phones together: twenty, then one every quarter minute. */
enum { POST_BURST = 4, POST_EVERY = 30, ALL_BURST = 20, ALL_EVERY = 15, REPORT_BURST = 5, REPORT_EVERY = 30 };

typedef struct { uint32_t seq, posted, parent; uint8_t category, state, reports, name_len; uint16_t text_len, spare; } record_head;
#define RECORD_MOST (sizeof(record_head) + LR_MESSAGE_NAME_BYTES + LR_MESSAGE_TEXT_BYTES)

static const char *key(int i, char out[8]) { snprintf(out, 8, "msg%02u", (unsigned)i % 100u); return out; }
static uint32_t up(const lr_messages *m) { return m->p->uptime(m->p->ctx); }

bool lr_messages_rules_ok(const lr_message_rules *r) {
    return r->mode <= LR_BOARD_OPEN && r->approve <= 1 && r->hours >= 1 && r->hours <= 720 && r->letters >= 80 && r->letters <= LR_MESSAGE_TEXT;
}

/* A whole record, into a buffer of RECORD_MOST. False when it is missing or damaged. */
static bool load(const lr_messages *m, int i, uint8_t *raw, record_head *h) {
    char k[8];
    int len = lr_record_read(m->p, key(i, k), KIND_MESSAGE, raw, RECORD_MOST);
    if (len < (int)sizeof *h) return false;
    memcpy(h, raw, sizeof *h);
    return h->seq && h->category < CATEGORIES && h->state <= LR_MSG_HIDDEN && h->name_len && h->name_len <= LR_MESSAGE_NAME_BYTES
        && h->text_len && h->text_len <= LR_MESSAGE_TEXT_BYTES && len == (int)(sizeof *h + h->name_len + h->text_len);
}

/* Writes the record again with the head as it is now. */
static bool rewrite(lr_messages *m, int at, const lr_message_head *now) {
    uint8_t *raw = lr_alloc(RECORD_MOST);
    record_head h;
    bool ok = raw && load(m, at, raw, &h);
    if (ok) {
        h.posted = now->posted; h.state = now->state; h.reports = now->reports;
        memcpy(raw, &h, sizeof h);
        char k[8];
        ok = lr_record_write(m->p, key(at, k), KIND_MESSAGE, raw, sizeof h + h.name_len + h.text_len);
    }
    if (raw) lr_wipe(raw, RECORD_MOST);
    lr_free(raw);
    if (ok) m->heads[at] = *now;
    return ok;
}

void lr_messages_open(lr_messages *m, const lr_platform *p) {
    memset(m, 0, sizeof *m);
    m->p = p;
    lr_message_rules r;
    if (lr_record_read(p, "board", KIND_RULES, &r, sizeof r) == (int)sizeof r && lr_messages_rules_ok(&r)) m->rules = r;
    else m->rules = (lr_message_rules){ .mode = LR_BOARD_CLOSED, .approve = 0, .hours = 48, .letters = 280 };
    uint8_t *raw = lr_alloc(RECORD_MOST);
    uint32_t top = 0;
    for (int i = 0; raw && i < LR_MESSAGES; i++) {
        record_head h;
        if (!load(m, i, raw, &h)) continue;
        m->heads[i] = (lr_message_head){ h.seq, h.posted, h.parent, h.category, h.state, h.reports, 0 };
        if (h.seq > top) top = h.seq;
    }
    if (raw) lr_wipe(raw, RECORD_MOST);
    lr_free(raw);
    if (top) m->next = top + 1;
    else { uint32_t v; p->random(p->ctx, (uint8_t *)&v, sizeof v); m->next = 1 + v % 100000u; }   /* numbers of erased messages don't come back */
    m->all = (lr_bucket){ 0, p->uptime(p->ctx), ALL_BURST };
}

bool lr_messages_set_rules(lr_messages *m, const lr_message_rules *wish) {
    if (!lr_messages_rules_ok(wish) || !lr_record_write(m->p, "board", KIND_RULES, wish, sizeof *wish)) return false;
    m->rules = *wish;
    return true;
}

int lr_messages_find(const lr_messages *m, uint32_t seq) {
    for (int i = 0; seq && i < LR_MESSAGES; i++) if (m->heads[i].seq == seq) return i;
    return -1;
}
static bool expired(const lr_messages *m, const lr_message_head *h, uint32_t now) {
    return now && h->posted && now > h->posted && now - h->posted >= m->rules.hours * 3600u;
}
bool lr_messages_shown(const lr_messages *m, int at, uint32_t now, bool owner) {
    const lr_message_head *h = &m->heads[at];
    if (!h->seq || expired(m, h, now)) return false;
    if (owner) return true;
    if (h->state != LR_MSG_VISIBLE) return false;
    int parent = lr_messages_find(m, h->parent);
    return parent < 0 || m->heads[parent].state == LR_MSG_VISIBLE;
}

int lr_messages_page(const lr_messages *m, uint32_t before, bool owner, uint32_t now, int *places, int most, bool *more) {
    int n = 0;
    uint32_t below = before ? before : UINT32_MAX;
    *more = false;
    for (;;) {
        int best = -1;
        for (int i = 0; i < LR_MESSAGES; i++)
            if (m->heads[i].seq < below && lr_messages_shown(m, i, now, owner) && (best < 0 || m->heads[i].seq > m->heads[best].seq)) best = i;
        if (best < 0) return n;
        if (n == most) { *more = true; return n; }
        places[n++] = best;
        below = m->heads[best].seq;
    }
}

bool lr_messages_read(const lr_messages *m, int at, char *name, char *text) {
    uint8_t *raw = lr_alloc(RECORD_MOST);
    record_head h;
    bool ok = raw && load(m, at, raw, &h) && h.seq == m->heads[at].seq;
    if (ok) {
        memcpy(name, raw + sizeof h, h.name_len); name[h.name_len] = 0;
        memcpy(text, raw + sizeof h + h.name_len, h.text_len); text[h.text_len] = 0;
    }
    if (raw) lr_wipe(raw, RECORD_MOST);
    lr_free(raw);
    return ok;
}

/* ---- How fast a phone may post ---- */
void lr_bucket_fill(lr_bucket *b, uint32_t now, uint16_t most, uint32_t every) {
    uint32_t gained = (now - b->stamp) / every;
    if (gained) { b->tokens = b->tokens + gained > most ? most : (uint16_t)(b->tokens + gained); b->stamp += gained * every; }
    if (b->tokens >= most) b->stamp = now;
}
/* The bucket of a phone, the longest unused one for a new phone. */
lr_bucket *lr_bucket_of(lr_bucket list[16], uint32_t phone, uint32_t now, uint16_t most, uint32_t every) {
    lr_bucket *old = &list[0];
    for (int i = 0; i < 16; i++) {
        if (list[i].stamp && list[i].phone == phone) { lr_bucket_fill(&list[i], now, most, every); return &list[i]; }
        if (list[i].stamp < old->stamp) old = &list[i];
    }
    *old = (lr_bucket){ phone, now ? now : 1, most };
    return old;
}

bool lr_messages_stopped(const lr_messages *m, uint32_t phone) {
    for (int i = 0; phone && i < 8; i++) if (m->stopped[i] == phone) return true;
    return false;
}
int lr_messages_count(const lr_messages *m, lr_message_state state) {
    int n = 0;
    for (int i = 0; i < LR_MESSAGES; i++) n += m->heads[i].seq && m->heads[i].state == state;
    return n;
}
int lr_messages_reported(const lr_messages *m) {
    int n = 0;
    for (int i = 0; i < LR_MESSAGES; i++) n += m->heads[i].seq && m->heads[i].reports;
    return n;
}

/* A free place, else the oldest too old one, else the oldest hidden one, else the oldest shown, else the oldest. */
static int room(const lr_messages *m, uint32_t now) {
    int best = 0, rank = 9;
    for (int i = 0; i < LR_MESSAGES; i++) {
        const lr_message_head *h = &m->heads[i];
        if (!h->seq) return i;
        int r = expired(m, h, now) ? 0 : h->state == LR_MSG_HIDDEN ? 1 : h->state == LR_MSG_VISIBLE ? 2 : 3;
        if (r < rank || (r == rank && h->seq < m->heads[best].seq)) { best = i; rank = r; }
    }
    return best;
}

lr_post_result lr_messages_post(lr_messages *m, uint32_t phone, uint32_t now, uint32_t parent, uint8_t category, const char *name, const char *text, uint32_t *seq, uint32_t *wait) {
    if (m->rules.mode != LR_BOARD_OPEN) return LR_POST_CLOSED;
    if (lr_messages_stopped(m, phone)) return LR_POST_STOPPED;
    size_t name_len = strlen(name), text_len = strlen(text);
    if (category >= CATEGORIES || !name_len || name_len > LR_MESSAGE_NAME_BYTES || !text_len || text_len > LR_MESSAGE_TEXT_BYTES) return LR_POST_NOT_FOUND;
    if (parent) {
        int at = lr_messages_find(m, parent);
        if (at < 0 || !lr_messages_shown(m, at, now, false)) return LR_POST_NOT_FOUND;
        if (lr_messages_find(m, m->heads[at].parent) >= 0) parent = m->heads[at].parent;          /* replies stay under the first one */
    }
    if (m->rules.approve && lr_messages_count(m, LR_MSG_WAITING) >= LR_MESSAGE_WAITING) return LR_POST_FULL;
    uint32_t t = up(m);
    lr_bucket *mine = lr_bucket_of(m->posting, phone, t, POST_BURST, POST_EVERY);
    lr_bucket_fill(&m->all, t, ALL_BURST, ALL_EVERY);
    if (!mine->tokens) { *wait = POST_EVERY - (t - mine->stamp) % POST_EVERY; return LR_POST_SLOW; }
    if (!m->all.tokens) { *wait = ALL_EVERY - (t - m->all.stamp) % ALL_EVERY; return LR_POST_SLOW; }
    mine->tokens--; m->all.tokens--;

    int at = room(m, now);
    uint8_t *raw = lr_alloc(RECORD_MOST);
    if (!raw) return LR_POST_NOT_STORED;
    record_head h = { m->next, now, parent, category, (uint8_t)(m->rules.approve ? LR_MSG_WAITING : LR_MSG_VISIBLE), 0, (uint8_t)name_len, (uint16_t)text_len, 0 };
    memcpy(raw, &h, sizeof h);
    memcpy(raw + sizeof h, name, name_len);
    memcpy(raw + sizeof h + name_len, text, text_len);
    char k[8];
    bool ok = lr_record_write(m->p, key(at, k), KIND_MESSAGE, raw, sizeof h + name_len + text_len);
    lr_wipe(raw, RECORD_MOST);
    lr_free(raw);
    if (!ok) return LR_POST_NOT_STORED;
    m->heads[at] = (lr_message_head){ h.seq, h.posted, h.parent, h.category, h.state, 0, 0 };
    m->sender[at] = phone;
    m->next++;
    *seq = h.seq;
    return LR_POSTED;
}

lr_post_result lr_messages_report(lr_messages *m, uint32_t phone, uint32_t now, uint32_t seq, uint32_t *wait) {
    if (m->rules.mode == LR_BOARD_CLOSED) return LR_POST_CLOSED;
    int at = lr_messages_find(m, seq);
    if (at < 0 || !lr_messages_shown(m, at, now, false)) return LR_POST_NOT_FOUND;
    for (int i = 0; i < 32; i++) if (m->reported[i].seq == seq && m->reported[i].phone == phone) return LR_POSTED;   /* once is enough */
    uint32_t t = up(m);
    lr_bucket *mine = lr_bucket_of(m->reporting, phone, t, REPORT_BURST, REPORT_EVERY);
    if (!mine->tokens) { *wait = REPORT_EVERY - (t - mine->stamp) % REPORT_EVERY; return LR_POST_SLOW; }
    mine->tokens--;
    lr_message_head head = m->heads[at];
    if (head.reports < 255) head.reports++;
    if (!rewrite(m, at, &head)) return LR_POST_NOT_STORED;
    m->reported[m->reported_next].phone = phone; m->reported[m->reported_next].seq = seq;
    m->reported_next = (uint8_t)((m->reported_next + 1) % 32);
    return LR_POSTED;
}

bool lr_messages_set_state(lr_messages *m, int at, uint8_t state) {
    lr_message_head head = m->heads[at];
    head.state = state;
    if (state == LR_MSG_VISIBLE) head.reports = 0;      /* the owner has looked at it */
    return rewrite(m, at, &head);
}

static bool drop(lr_messages *m, int at) {
    char k[8];
    if (!m->p->save(m->p->ctx, key(at, k), NULL, 0)) return false;
    memset(&m->heads[at], 0, sizeof m->heads[at]);
    m->sender[at] = 0;
    return true;
}
bool lr_messages_remove(lr_messages *m, int at) {
    uint32_t seq = m->heads[at].seq;
    bool ok = drop(m, at);
    for (int i = 0; ok && i < LR_MESSAGES; i++) if (m->heads[i].seq && m->heads[i].parent == seq) ok = drop(m, i);
    return ok;
}
bool lr_messages_clear(lr_messages *m) {
    bool ok = true;
    for (int i = 0; i < LR_MESSAGES; i++) if (m->heads[i].seq) ok = drop(m, i) && ok;
    memset(m->reported, 0, sizeof m->reported);
    return ok;
}
bool lr_messages_stop_sender(lr_messages *m, int at) {
    uint32_t phone = m->sender[at];
    if (!phone) return false;
    if (!lr_messages_stopped(m, phone)) { m->stopped[m->stopped_next] = phone; m->stopped_next = (uint8_t)((m->stopped_next + 1) % 8); }
    return true;
}
bool lr_messages_tidy(lr_messages *m, uint32_t now) {
    if (!now) return false;
    for (int i = 0; i < LR_MESSAGES; i++) {
        lr_message_head head = m->heads[i];
        if (!head.seq) continue;
        if (expired(m, &head, now)) return drop(m, i);
        if (!head.posted) { head.posted = now; return rewrite(m, i, &head); }    /* its hours start now */
    }
    return false;
}
