#include "lr_desk.h"
#include <stdio.h>
#include <string.h>
#include "lr_config.h"

enum { KIND_SUPPLY = 0x4C525303, KIND_NOTE = 0x4C525304 };

typedef struct { uint32_t seq, have, use, counted; uint8_t name_len, unit_len, spare[2]; } supply_record;
typedef struct { uint32_t seq, time; uint16_t len, spare; } note_record;
#define SUPPLY_MOST (sizeof(supply_record) + LR_SUPPLY_NAME_BYTES + LR_SUPPLY_UNIT_BYTES)
#define NOTE_MOST (sizeof(note_record) + LR_NOTE_BYTES)
#define MOST (SUPPLY_MOST > NOTE_MOST ? SUPPLY_MOST : NOTE_MOST)

static const char *supply_key(int i, char out[8]) { snprintf(out, 8, "su%02u", (unsigned)i % 100u); return out; }
static const char *note_key(int i, char out[8]) { snprintf(out, 8, "nt%02u", (unsigned)i % 100u); return out; }

/* A whole record, into a buffer of MOST. False when it is missing or damaged. */
static bool load_supply(const lr_desk *s, int i, uint8_t *raw, supply_record *h) {
    char k[8];
    int len = lr_record_read(s->p, supply_key(i, k), KIND_SUPPLY, raw, SUPPLY_MOST);
    if (len < (int)sizeof *h) return false;
    memcpy(h, raw, sizeof *h);
    return h->seq && h->have <= LR_SUPPLY_MOST && h->use <= LR_SUPPLY_MOST && h->name_len && h->name_len <= LR_SUPPLY_NAME_BYTES
        && h->unit_len <= LR_SUPPLY_UNIT_BYTES && len == (int)(sizeof *h + h->name_len + h->unit_len);
}

static bool load_note(const lr_desk *s, int i, uint8_t *raw, note_record *h) {
    char k[8];
    int len = lr_record_read(s->p, note_key(i, k), KIND_NOTE, raw, NOTE_MOST);
    if (len < (int)sizeof *h) return false;
    memcpy(h, raw, sizeof *h);
    return h->seq && h->len && h->len <= LR_NOTE_BYTES && len == (int)(sizeof *h + h->len);
}

static void done_with(uint8_t *raw) { if (raw) lr_wipe(raw, MOST); lr_free(raw); }

void lr_desk_open(lr_desk *s, const lr_platform *p) {
    memset(s, 0, sizeof *s);
    s->p = p;
    uint8_t *raw = lr_alloc(MOST);
    uint32_t top = 0;
    for (int i = 0; raw && i < LR_SUPPLIES; i++) {
        supply_record h;
        if (!load_supply(s, i, raw, &h)) continue;
        s->supplies[i] = (lr_supply_head){ .seq = h.seq, .have = h.have, .use = h.use, .counted = h.counted };
        if (h.seq > top) top = h.seq;
    }
    for (int i = 0; raw && i < LR_NOTES; i++) {
        note_record h;
        if (!load_note(s, i, raw, &h)) continue;
        s->notes[i] = (lr_note_head){ .seq = h.seq, .time = h.time };
        if (h.seq > top) top = h.seq;
    }
    done_with(raw);
    if (top) s->next = top + 1;
    else { uint32_t v; p->random(p->ctx, (uint8_t *)&v, sizeof v); s->next = 1 + v % 100000u; }
}

int lr_supply_find(const lr_desk *s, uint32_t seq) {
    for (int i = 0; i < LR_SUPPLIES; i++) if (s->supplies[i].seq == seq) return i;
    return -1;
}

int lr_supply_list(const lr_desk *s, int places[LR_SUPPLIES]) {
    int n = 0;
    uint32_t above = 0;
    for (;;) {
        int best = -1;
        for (int i = 0; i < LR_SUPPLIES; i++) {
            uint32_t seq = s->supplies[i].seq;
            if (seq > above && (best < 0 || seq < s->supplies[best].seq)) best = i;
        }
        if (best < 0) return n;
        places[n++] = best;
        above = s->supplies[best].seq;
    }
}

bool lr_supply_save(lr_desk *s, int at, const char *name, const char *unit, uint32_t have, uint32_t use, uint32_t now) {
    size_t name_len = strlen(name), unit_len = strlen(unit);
    if (at < 0 || at >= LR_SUPPLIES || !name_len || name_len > LR_SUPPLY_NAME_BYTES || unit_len > LR_SUPPLY_UNIT_BYTES
        || have > LR_SUPPLY_MOST || use > LR_SUPPLY_MOST) return false;
    uint8_t *raw = lr_alloc(MOST);
    if (!raw) return false;
    supply_record h;
    memset(&h, 0, sizeof h);
    h.seq = s->supplies[at].seq ? s->supplies[at].seq : s->next;
    h.have = have; h.use = use; h.counted = now;
    h.name_len = (uint8_t)name_len; h.unit_len = (uint8_t)unit_len;
    memcpy(raw, &h, sizeof h);
    memcpy(raw + sizeof h, name, name_len);
    memcpy(raw + sizeof h + name_len, unit, unit_len);
    char k[8];
    bool ok = lr_record_write(s->p, supply_key(at, k), KIND_SUPPLY, raw, sizeof h + name_len + unit_len);
    done_with(raw);
    if (!ok) return false;
    if (h.seq == s->next) s->next++;
    s->supplies[at] = (lr_supply_head){ .seq = h.seq, .have = have, .use = use, .counted = now };
    return true;
}

bool lr_supply_read(const lr_desk *s, int at, char *name, char *unit) {
    uint8_t *raw = lr_alloc(MOST);
    supply_record h;
    bool ok = raw && load_supply(s, at, raw, &h) && h.seq == s->supplies[at].seq;
    if (ok) {
        memcpy(name, raw + sizeof h, h.name_len); name[h.name_len] = 0;
        memcpy(unit, raw + sizeof h + h.name_len, h.unit_len); unit[h.unit_len] = 0;
    }
    done_with(raw);
    return ok;
}

bool lr_supply_remove(lr_desk *s, int at) {
    char k[8];
    if (!s->p->save(s->p->ctx, supply_key(at, k), NULL, 0)) return false;
    lr_wipe(&s->supplies[at], sizeof s->supplies[at]);
    return true;
}

bool lr_note_add(lr_desk *s, const char *text, uint32_t now) {
    size_t len = strlen(text);
    if (!len || len > LR_NOTE_BYTES) return false;
    int at = 0;
    for (int i = 0; i < LR_NOTES; i++) {
        if (!s->notes[i].seq) { at = i; break; }
        if (s->notes[i].seq < s->notes[at].seq) at = i;
    }
    uint8_t *raw = lr_alloc(MOST);
    if (!raw) return false;
    note_record h;
    memset(&h, 0, sizeof h);
    h.seq = s->next; h.time = now; h.len = (uint16_t)len;
    memcpy(raw, &h, sizeof h);
    memcpy(raw + sizeof h, text, len);
    char k[8];
    bool ok = lr_record_write(s->p, note_key(at, k), KIND_NOTE, raw, sizeof h + len);
    done_with(raw);
    if (!ok) return false;
    s->notes[at] = (lr_note_head){ .seq = h.seq, .time = now };
    s->next++;
    return true;
}

int lr_note_find(const lr_desk *s, uint32_t seq) {
    for (int i = 0; seq && i < LR_NOTES; i++) if (s->notes[i].seq == seq) return i;
    return -1;
}

int lr_note_list(const lr_desk *s, int places[LR_NOTES]) {
    int n = 0;
    uint32_t below = UINT32_MAX;
    for (;;) {
        int best = -1;
        for (int i = 0; i < LR_NOTES; i++) {
            uint32_t seq = s->notes[i].seq;
            if (seq && seq < below && (best < 0 || seq > s->notes[best].seq)) best = i;
        }
        if (best < 0) return n;
        places[n++] = best;
        below = s->notes[best].seq;
    }
}

bool lr_note_read(const lr_desk *s, int at, char *text) {
    uint8_t *raw = lr_alloc(MOST);
    note_record h;
    bool ok = raw && load_note(s, at, raw, &h) && h.seq == s->notes[at].seq;
    if (ok) { memcpy(text, raw + sizeof h, h.len); text[h.len] = 0; }
    done_with(raw);
    return ok;
}

bool lr_note_remove(lr_desk *s, int at) {
    char k[8];
    if (!s->p->save(s->p->ctx, note_key(at, k), NULL, 0)) return false;
    lr_wipe(&s->notes[at], sizeof s->notes[at]);
    return true;
}

bool lr_notes_clear(lr_desk *s) {
    bool ok = true;
    for (int i = 0; i < LR_NOTES; i++) if (s->notes[i].seq) ok = lr_note_remove(s, i) && ok;
    return ok;
}
