#include "lr_base.h"
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef ESP_PLATFORM
#include "esp_heap_caps.h"
#endif

void *lr_alloc(size_t size) {
#ifdef ESP_PLATFORM
    void *memory = heap_caps_calloc(1, size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    return memory ? memory : heap_caps_calloc(1, size, MALLOC_CAP_8BIT);
#else
    return calloc(1, size ? size : 1);
#endif
}
void lr_free(void *memory) { free(memory); }
void lr_wipe(void *memory, size_t size) { volatile uint8_t *p = memory; while (size--) *p++ = 0; }

void lr_buf_init(lr_buf *b, size_t max) { memset(b, 0, sizeof *b); b->max = max; }
void lr_buf_free(lr_buf *b) { if (b->data) { lr_wipe(b->data, b->cap); lr_free(b->data); } memset(b, 0, sizeof *b); }
void lr_putn(lr_buf *b, const char *text, size_t len) {
    if (b->failed) return;
    if (len > b->max || b->len > b->max - len) { b->failed = true; return; }
    if (b->len + len + 1 > b->cap) {
        size_t cap = b->cap ? b->cap : 512;
        while (cap < b->len + len + 1) cap *= 2;
        char *bigger = lr_alloc(cap);
        if (!bigger) { b->failed = true; return; }
        if (b->data) { memcpy(bigger, b->data, b->len); lr_wipe(b->data, b->cap); lr_free(b->data); }
        b->data = bigger; b->cap = cap;
    }
    if (len) memcpy(b->data + b->len, text, len);
    b->len += len;
    b->data[b->len] = 0;
}
void lr_put(lr_buf *b, const char *text) { lr_putn(b, text, strlen(text)); }
void lr_putf(lr_buf *b, const char *format, ...) {
    char small[256];
    va_list list; va_start(list, format);
    int len = vsnprintf(small, sizeof small, format, list);
    va_end(list);
    if (len < 0 || (size_t)len >= sizeof small) { b->failed = true; return; }
    lr_putn(b, small, (size_t)len);
}
void lr_put_text(lr_buf *b, const char *text) {
    lr_put(b, "\"");
    const char *from = text;
    for (const char *p = text; *p; p++) {
        unsigned char c = (unsigned char)*p;
        if (c >= 0x20 && c != '"' && c != '\\' && c != 0x7f) continue;
        lr_putn(b, from, (size_t)(p - from));
        from = p + 1;
        if (c == '"' || c == '\\') { char two[2] = { '\\', (char)c }; lr_putn(b, two, 2); }
        else if (c == '\n') lr_put(b, "\\n");
        else lr_putf(b, "\\u%04x", c);
    }
    lr_put(b, from);
    lr_put(b, "\"");
}
void lr_put_text_or_null(lr_buf *b, const char *text) { if (text && *text) lr_put_text(b, text); else lr_put(b, "null"); }
void lr_put_time(lr_buf *b, uint32_t t) { if (t) lr_putf(b, "%lu", (unsigned long)t); else lr_put(b, "null"); }

bool lr_copy(char *out, size_t cap, const char *text) {
    size_t len = strlen(text);
    if (len >= cap) { if (cap) out[0] = 0; return false; }
    memcpy(out, text, len + 1);
    return true;
}
void lr_hex(char *out, const uint8_t *bytes, size_t len) {
    static const char digits[] = "0123456789abcdef";
    for (size_t i = 0; i < len; i++) { out[2 * i] = digits[bytes[i] >> 4]; out[2 * i + 1] = digits[bytes[i] & 15]; }
    out[2 * len] = 0;
}
static int hex_value(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1; }
bool lr_unhex(uint8_t *out, size_t len, const char *text) {
    for (size_t i = 0; i < len; i++) {
        int high = hex_value(text[2 * i]);
        int low = high < 0 ? -1 : hex_value(text[2 * i + 1]);
        if (low < 0) return false;
        out[i] = (uint8_t)(high << 4 | low);
    }
    return text[2 * len] == 0;
}
uint32_t lr_crc32(const void *data, size_t len) {
    const uint8_t *p = data;
    uint32_t crc = 0xFFFFFFFFu;
    while (len--) { crc ^= *p++; for (int i = 0; i < 8; i++) crc = crc >> 1 ^ (0xEDB88320u & (0u - (crc & 1u))); }
    return ~crc;
}
size_t lr_utf8_count(const char *text) { size_t n = 0; for (; *text; text++) if (((unsigned char)*text & 0xC0) != 0x80) n++; return n; }
bool lr_same(const void *a, const void *b, size_t len) {
    const volatile uint8_t *x = a, *y = b;
    uint8_t different = 0;
    while (len--) different |= (uint8_t)(*x++ ^ *y++);
    return different == 0;
}

/* ---- Versions such as 1.2.3 or 1.2.3-beta.4 ---- */
static bool digit(char c) { return c >= '0' && c <= '9'; }
static bool letter(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
static const char *version_numbers(const char *v, uint32_t out[3]) {
    for (int part = 0; part < 3; part++) {
        int digits = 0;
        out[part] = 0;
        while (digit(*v)) { out[part] = out[part] * 10 + (uint32_t)(*v++ - '0'); if (++digits > 5) return NULL; }
        if (!digits || (part < 2 && *v++ != '.')) return NULL;
    }
    return v;
}
bool lr_version_ok(const char *v) {
    uint32_t n[3];
    const char *rest = version_numbers(v, n);
    if (!rest) return false;
    if (!*rest) return true;
    if (*rest++ != '-') return false;
    size_t len = strlen(rest);
    if (len < 1 || len > 24) return false;
    for (; *rest; rest++) if (!digit(*rest) && !letter(*rest) && *rest != '.' && *rest != '-') return false;
    return true;
}
int lr_version_compare(const char *a, const char *b) {
    uint32_t x[3], y[3];
    const char *p = version_numbers(a, x), *q = version_numbers(b, y);
    if (!p || !q) return 0;
    for (int i = 0; i < 3; i++) if (x[i] != y[i]) return x[i] < y[i] ? -1 : 1;
    if (!*p || !*q) return *p ? -1 : *q ? 1 : 0;   /* 1.0.0-beta comes before 1.0.0 */
    p++; q++;
    while (*p && *q) {
        size_t m = strcspn(p, "."), n = strcspn(q, ".");
        bool pn = strspn(p, "0123456789") >= m, qn = strspn(q, "0123456789") >= n;
        if (pn && qn) {
            unsigned long long v = strtoull(p, NULL, 10), w = strtoull(q, NULL, 10);
            if (v != w) return v < w ? -1 : 1;
        } else if (pn != qn) return pn ? -1 : 1;
        else {
            int c = strncmp(p, q, m < n ? m : n);
            if (c) return c < 0 ? -1 : 1;
            if (m != n) return m < n ? -1 : 1;
        }
        p += m; q += n;
        if (*p) p++;
        if (*q) q++;
    }
    return *p ? 1 : *q ? -1 : 0;
}
bool lr_package_id_ok(const char *id) {
    size_t len = strlen(id);
    if (len < 1 || len > 40 || id[0] == '-') return false;
    for (; *id; id++) if (!digit(*id) && !(*id >= 'a' && *id <= 'z') && *id != '-') return false;
    return true;
}
/* Every part starts with a letter, digit, "-" or "_", and doesn't end in a dot, which a FAT card would drop. So "..",
   hidden names and empty parts can't pass. */
bool lr_file_path_ok(const char *path) {
    size_t len = strlen(path);
    if (len < 1 || len > 96) return false;
    bool first = true;
    char last = 0;
    for (; *path; last = *path++) {
        if (*path == '/') { if (first || last == '.') return false; first = true; continue; }
        bool word = digit(*path) || letter(*path) || *path == '-' || *path == '_';
        if (!word && (first || *path != '.')) return false;
        first = false;
    }
    return !first && last != '.';
}
