#include "lr_json.h"
#include <stdio.h>
#include <string.h>

typedef struct { lr_json *j; const char *p, *end; int depth; } parser;
static int value(parser *s);
static void space(parser *s) { while (s->p < s->end && (*s->p == ' ' || *s->p == '\t' || *s->p == '\n' || *s->p == '\r')) s->p++; }
static int token(parser *s, lr_json_type type) {
    if (s->j->used >= s->j->cap) return -1;
    lr_token *t = &s->j->tokens[s->j->used];
    memset(t, 0, sizeof *t);
    t->type = (uint8_t)type;
    t->start = (uint32_t)(s->p - s->j->text);
    return (int)s->j->used++;
}
static int utf8_length(const unsigned char *p, const unsigned char *end) {
    if (*p < 0x80) return 1;
    int n = (*p & 0xE0) == 0xC0 ? 2 : (*p & 0xF0) == 0xE0 ? 3 : (*p & 0xF8) == 0xF0 ? 4 : 0;
    if (!n || end - p < n) return 0;
    uint32_t c = *p & (0xFF >> (n + 1));
    for (int i = 1; i < n; i++) { if ((p[i] & 0xC0) != 0x80) return 0; c = c << 6 | (p[i] & 0x3F); }
    static const uint32_t least[] = { 0, 0, 0x80, 0x800, 0x10000 };
    return c < least[n] || c > 0x10FFFF || (c >= 0xD800 && c <= 0xDFFF) ? 0 : n;
}
static int four_hex(const char *p) {
    int v = 0;
    for (int i = 0; i < 4; i++) { char c = p[i]; int d = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; if (d < 0) return -1; v = v << 4 | d; }
    return v;
}
static int string(parser *s) {
    if (s->p >= s->end || *s->p != '"') return -1;
    s->p++;
    int at = token(s, LR_J_STRING);
    if (at < 0) return -1;
    while (s->p < s->end && *s->p != '"') {
        unsigned char c = (unsigned char)*s->p;
        if (c < 0x20) return -1;
        if (c != '\\') { int n = utf8_length((const unsigned char *)s->p, (const unsigned char *)s->end); if (!n) return -1; s->p += n; continue; }
        s->j->tokens[at].escaped = true;
        if (s->end - s->p < 2) return -1;
        char e = s->p[1];
        if (e != 'u') { if (!e || !strchr("\"\\/bfnrt", e)) return -1; s->p += 2; continue; }
        if (s->end - s->p < 6) return -1;
        int u = four_hex(s->p + 2);
        if (u <= 0 || (u >= 0xDC00 && u <= 0xDFFF)) return -1;     /* no NUL, no lone half */
        s->p += 6;
        if (u >= 0xD800 && u <= 0xDBFF) {
            if (s->end - s->p < 6 || s->p[0] != '\\' || s->p[1] != 'u') return -1;
            int v = four_hex(s->p + 2);
            if (v < 0xDC00 || v > 0xDFFF) return -1;
            s->p += 6;
        }
    }
    if (s->p >= s->end) return -1;
    s->j->tokens[at].end = (uint32_t)(s->p - s->j->text);
    s->j->tokens[at].next = s->j->used;
    s->p++;
    return at;
}
static bool numeral(parser *s) { const char *from = s->p; while (s->p < s->end && *s->p >= '0' && *s->p <= '9') s->p++; return s->p > from; }
static int number(parser *s) {
    int at = token(s, LR_J_NUMBER);
    if (at < 0) return -1;
    if (*s->p == '-') s->p++;
    if (s->p < s->end && *s->p == '0') s->p++; else if (!numeral(s)) return -1;
    if (s->p < s->end && *s->p == '.') { s->p++; if (!numeral(s)) return -1; }
    if (s->p < s->end && (*s->p == 'e' || *s->p == 'E')) { s->p++; if (s->p < s->end && (*s->p == '+' || *s->p == '-')) s->p++; if (!numeral(s)) return -1; }
    s->j->tokens[at].end = (uint32_t)(s->p - s->j->text);
    s->j->tokens[at].next = s->j->used;
    return at;
}
static int word(parser *s, const char *text, lr_json_type type) {
    size_t len = strlen(text);
    if ((size_t)(s->end - s->p) < len || memcmp(s->p, text, len)) return -1;
    int at = token(s, type);
    if (at < 0) return -1;
    s->p += len;
    s->j->tokens[at].end = (uint32_t)(s->p - s->j->text);
    s->j->tokens[at].next = s->j->used;
    return at;
}
static int group(parser *s, bool object) {
    int at = token(s, object ? LR_J_OBJECT : LR_J_ARRAY);
    if (at < 0 || ++s->depth > 8) return -1;
    char close = object ? '}' : ']';
    s->p++;
    space(s);
    if (s->p < s->end && *s->p == close) goto done;
    for (;;) {
        space(s);
        if (object) {
            int key = string(s);
            if (key < 0 || s->j->tokens[key].escaped) return -1;
            const lr_token *k = &s->j->tokens[key];
            for (uint32_t other = (uint32_t)at + 1; other < (uint32_t)key; other = s->j->tokens[other + 1].next) {
                const lr_token *o = &s->j->tokens[other];
                if (o->end - o->start == k->end - k->start && !memcmp(s->j->text + o->start, s->j->text + k->start, k->end - k->start)) return -1;
            }
            space(s);
            if (s->p >= s->end || *s->p++ != ':') return -1;
        }
        space(s);
        if (value(s) < 0) return -1;
        s->j->tokens[at].count++;
        space(s);
        if (s->p >= s->end) return -1;
        if (*s->p == close) break;
        if (*s->p++ != ',') return -1;
    }
done:
    s->p++;
    s->depth--;
    s->j->tokens[at].end = (uint32_t)(s->p - s->j->text);
    s->j->tokens[at].next = s->j->used;
    return at;
}
static int value(parser *s) {
    if (s->p >= s->end) return -1;
    switch (*s->p) {
        case '{': return group(s, true);
        case '[': return group(s, false);
        case '"': return string(s);
        case 't': return word(s, "true", LR_J_TRUE);
        case 'f': return word(s, "false", LR_J_FALSE);
        case 'n': return word(s, "null", LR_J_NULL);
        default: return *s->p == '-' || (*s->p >= '0' && *s->p <= '9') ? number(s) : -1;
    }
}
bool lr_json_parse(lr_json *j, const char *text, size_t len, lr_token *tokens, uint32_t cap) {
    j->text = text; j->tokens = tokens; j->used = 0; j->cap = cap;
    parser s = { j, text, text + len, 0 };
    space(&s);
    if (value(&s) < 0) return false;
    space(&s);
    return s.p == s.end;
}
bool lr_json_is(const lr_json *j, int t, lr_json_type type) { return t >= 0 && (uint32_t)t < j->used && j->tokens[t].type == type; }
bool lr_json_key(const lr_json *j, int t, const char *key) {
    const lr_token *k = &j->tokens[t];
    size_t len = strlen(key);
    return k->end - k->start == len && !memcmp(j->text + k->start, key, len);
}
int lr_json_get(const lr_json *j, int object, const char *key) {
    if (!lr_json_is(j, object, LR_J_OBJECT)) return -1;
    for (uint32_t t = (uint32_t)object + 1; t < j->tokens[object].next; t = j->tokens[t + 1].next) if (lr_json_key(j, (int)t, key)) return (int)t + 1;
    return -1;
}
int lr_json_string(const lr_json *j, int t, char *out, size_t cap) {
    if (!cap) return -1;
    out[0] = 0;
    if (!lr_json_is(j, t, LR_J_STRING)) return -1;
    const char *p = j->text + j->tokens[t].start, *end = j->text + j->tokens[t].end;
    size_t n = 0;
    while (p < end) {
        char bytes[4];
        size_t len = 1;
        if (*p != '\\') bytes[0] = *p++;
        else if (p[1] != 'u') {
            char e = p[1];
            bytes[0] = e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e == 'b' ? '\b' : e == 'f' ? '\f' : e;
            p += 2;
        } else {
            uint32_t c = (uint32_t)four_hex(p + 2);
            p += 6;
            if (c >= 0xD800 && c <= 0xDBFF) { c = 0x10000 + ((c - 0xD800) << 10) + ((uint32_t)four_hex(p + 2) - 0xDC00); p += 6; }
            if (c < 0x80) bytes[0] = (char)c;
            else if (c < 0x800) { bytes[0] = (char)(0xC0 | c >> 6); bytes[1] = (char)(0x80 | (c & 0x3F)); len = 2; }
            else if (c < 0x10000) { bytes[0] = (char)(0xE0 | c >> 12); bytes[1] = (char)(0x80 | (c >> 6 & 0x3F)); bytes[2] = (char)(0x80 | (c & 0x3F)); len = 3; }
            else { bytes[0] = (char)(0xF0 | c >> 18); bytes[1] = (char)(0x80 | (c >> 12 & 0x3F)); bytes[2] = (char)(0x80 | (c >> 6 & 0x3F)); bytes[3] = (char)(0x80 | (c & 0x3F)); len = 4; }
        }
        if (n + len >= cap) { out[0] = 0; return -1; }
        memcpy(out + n, bytes, len);
        n += len;
    }
    out[n] = 0;
    return (int)n;
}
bool lr_json_integer(const lr_json *j, int t, int64_t *out) {
    if (!lr_json_is(j, t, LR_J_NUMBER)) return false;
    const char *p = j->text + j->tokens[t].start, *end = j->text + j->tokens[t].end;
    bool minus = *p == '-';
    if (minus) p++;
    if (end - p > 15) return false;
    int64_t v = 0;
    for (; p < end; p++) { if (*p < '0' || *p > '9') return false; v = v * 10 + (*p - '0'); }
    *out = minus ? -v : v;
    return true;
}

/* ---- Reader ---- */
void lr_read_begin(lr_reader *r, const lr_json *j, int object, const char *prefix) {
    memset(r, 0, sizeof *r);
    r->j = j; r->object = object; r->prefix = prefix;
    if (!lr_json_is(j, object, LR_J_OBJECT)) lr_read_bad(r, "");
}
void lr_read_bad(lr_reader *r, const char *name) {
    if (r->bad) return;
    r->bad = true;
    snprintf(r->field, sizeof r->field, "%s%.24s", r->prefix, name);
}
static int find(lr_reader *r, const char *name) { int t = lr_json_get(r->j, r->object, name); if (t >= 0) r->seen++; else lr_read_bad(r, name); return t; }
bool lr_read_has(lr_reader *r, const char *name) { return lr_json_get(r->j, r->object, name) >= 0; }
bool lr_read_text(lr_reader *r, const char *name, char *out, size_t cap, size_t least, size_t most) {
    if (cap) out[0] = 0;
    int t = find(r, name);
    if (t < 0) return false;
    size_t count = lr_json_string(r->j, t, out, cap) < 0 ? SIZE_MAX : lr_utf8_count(out);
    if (count == SIZE_MAX || count < least || count > most) { lr_read_bad(r, name); return false; }
    return true;
}
bool lr_read_int(lr_reader *r, const char *name, int64_t least, int64_t most, int64_t *out) {
    int t = find(r, name);
    if (t < 0) return false;
    if (!lr_json_integer(r->j, t, out) || *out < least || *out > most) { lr_read_bad(r, name); return false; }
    return true;
}
bool lr_read_time(lr_reader *r, const char *name, uint32_t *out) {
    *out = 0;
    int t = find(r, name);
    if (t < 0) return false;
    if (lr_json_is(r->j, t, LR_J_NULL)) return true;
    int64_t v;
    if (!lr_json_integer(r->j, t, &v) || v < 1700000000 || v > 4102444800LL) { lr_read_bad(r, name); return false; }
    *out = (uint32_t)v;
    return true;
}
bool lr_read_nullable(lr_reader *r, const char *name, char *out, size_t cap) {
    out[0] = 0;
    int t = find(r, name);
    if (t < 0) return false;
    if (lr_json_is(r->j, t, LR_J_NULL)) return true;
    if (lr_json_string(r->j, t, out, cap) < 1) { lr_read_bad(r, name); return false; }
    return true;
}
bool lr_read_bool(lr_reader *r, const char *name, bool *out) {
    *out = false;
    int t = find(r, name);
    if (t < 0) return false;
    if (!lr_json_is(r->j, t, LR_J_TRUE) && !lr_json_is(r->j, t, LR_J_FALSE)) { lr_read_bad(r, name); return false; }
    *out = lr_json_is(r->j, t, LR_J_TRUE);
    return true;
}
int lr_read_choice(lr_reader *r, const char *name, const char *const *choices) {
    int t = find(r, name);
    if (t < 0) return -1;
    char text[32];
    if (lr_json_string(r->j, t, text, sizeof text) >= 0) for (int i = 0; choices[i]; i++) if (!strcmp(text, choices[i])) return i;
    lr_read_bad(r, name);
    return -1;
}
int lr_read_part(lr_reader *r, const char *name, lr_json_type type) {
    int t = find(r, name);
    if (t >= 0 && !lr_json_is(r->j, t, type)) { lr_read_bad(r, name); return -1; }
    return t;
}
bool lr_read_end(lr_reader *r) {
    if (!r->bad && r->seen != r->j->tokens[r->object].count) lr_read_bad(r, "");
    return !r->bad;
}

static bool language_ok(const char *k, size_t len) {
    size_t small = 0;
    while (small < len && k[small] >= 'a' && k[small] <= 'z') small++;
    if (small < 2 || small > 3) return false;
    return small == len || (len == small + 3 && k[small] == '-' && k[small + 1] >= 'A' && k[small + 1] <= 'Z' && k[small + 2] >= 'A' && k[small + 2] <= 'Z');
}
bool lr_json_languages(const lr_json *j, int object, size_t most, lr_buf *out) {
    if (!lr_json_is(j, object, LR_J_OBJECT) || !j->tokens[object].count || j->tokens[object].count > 8) return false;
    size_t cap = most * 4 + 1;
    char *text = lr_alloc(cap);
    if (!text) return false;
    bool ok = true, first = true;
    lr_put(out, "{");
    bool english = lr_json_get(j, object, "en") >= 0;
    ok = english;                                            /* every page falls back to it */
    for (uint32_t t = (uint32_t)object + 1; ok && t < j->tokens[object].next; t = j->tokens[t + 1].next) {
        const lr_token *k = &j->tokens[t];
        ok = language_ok(j->text + k->start, k->end - k->start) && lr_json_string(j, (int)t + 1, text, cap) > 0 && lr_utf8_count(text) <= most;
        if (!ok) break;
        if (!first) lr_put(out, ",");
        first = false;
        lr_put(out, "\""); lr_putn(out, j->text + k->start, k->end - k->start); lr_put(out, "\":");
        lr_put_text(out, text);
    }
    lr_put(out, "}");
    lr_free(text);
    return ok && !out->failed;
}
