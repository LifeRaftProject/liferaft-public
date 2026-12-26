#include "lr_http.h"
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static const struct { int status; const char *words; } WORDS[] = { { 200, "OK" }, { 206, "Partial Content" }, { 302, "Found" }, { 304, "Not Modified" }, { 400, "Bad Request" }, { 401, "Unauthorized" }, { 403, "Forbidden" }, { 404, "Not Found" }, { 405, "Method Not Allowed" }, { 409, "Conflict" }, { 413, "Content Too Large" }, { 415, "Unsupported Media Type" }, { 416, "Range Not Satisfiable" }, { 429, "Too Many Requests" }, { 431, "Request Header Fields Too Large" }, { 500, "Internal Server Error" }, { 503, "Service Unavailable" } };
typedef struct { char *out; size_t len; bool full; } head;
static void __attribute__((format(printf, 2, 3))) add(head *h, const char *format, ...) {
    va_list list;
    va_start(list, format);
    int n = vsnprintf(h->out + h->len, LR_HTTP_HEAD - h->len, format, list);
    va_end(list);
    if (n < 0 || (size_t)n >= LR_HTTP_HEAD - h->len) h->full = true; else h->len += (size_t)n;
}
size_t lr_http_length(const lr_answer *o) { return o->status == 304 ? 0 : o->asset ? o->asset->length : o->file[0] ? o->length : o->body.len; }
size_t lr_http_head(const lr_answer *o, bool close, char out[LR_HTTP_HEAD]) {
    head h = { out, 0, false };
    const char *words = "Error";
    for (size_t i = 0; i < sizeof WORDS / sizeof WORDS[0]; i++) if (WORDS[i].status == o->status) words = WORDS[i].words;
    add(&h, "HTTP/1.1 %d %s\r\n", o->status, words);
    if (o->status != 304) add(&h, "Content-Length: %lu\r\n", (unsigned long)lr_http_length(o));
    add(&h, "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n");
    if (o->type) add(&h, "Content-Type: %s\r\n", o->type);
    if (o->csp) add(&h, "Content-Security-Policy: %s\r\n", o->csp);
    if (o->cache) add(&h, "Cache-Control: %s\r\n", o->cache);
    if (o->etag[0]) add(&h, "ETag: %s\r\n", o->etag);
    if (o->location[0]) add(&h, "Location: %s\r\n", o->location);
    if (o->cookie[0]) add(&h, "Set-Cookie: %s\r\n", o->cookie);
    if (o->range[0]) add(&h, "Content-Range: %s\r\n", o->range);
    if (o->allow_retry[0]) add(&h, "Retry-After: %s\r\n", o->allow_retry);
    if (o->name[0]) add(&h, "Content-Disposition: attachment; filename=\"%s\"\r\n", o->name);
    if (o->asset && o->asset->packed) add(&h, "Content-Encoding: gzip\r\n");
    if (close) add(&h, "Connection: close\r\n");
    add(&h, "\r\n");
    return h.full ? 0 : h.len;
}

/* ---- Reading ---- */
/* Where the empty line ends, or one of the words from the header. */
static int find_end(const char *text, size_t len) {
    for (size_t i = 0; i < len && i < LR_HTTP_MOST; i++) {
        unsigned char c = (unsigned char)text[i], before = i ? (unsigned char)text[i - 1] : 0;
        if (!i && (c < 'A' || c > 'Z')) return LR_HTTP_BAD;             /* no request at all, for example an attempt at https */
        if ((c == '\n') != (before == '\r')) return LR_HTTP_BAD;        /* the two belong together */
        if (c == 127 || (c < 32 && c != '\r' && c != '\n' && c != '\t')) return LR_HTTP_BAD;
        if (c == '\n' && i >= 3 && text[i - 2] == '\n') return (int)i + 1;
    }
    return len >= LR_HTTP_MOST ? LR_HTTP_TOO_LONG : LR_HTTP_MORE;
}
bool lr_http_end(const char *text, size_t len) { return find_end(text, len) != LR_HTTP_MORE; }
static bool name_letter(char c) { return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c && strchr("!#$%&'*+-.^_`|~", c)); }
static bool same_name(const char *a, const char *small) { for (; *a && *small; a++, small++) if ((*a >= 'A' && *a <= 'Z' ? *a + 32 : *a) != *small) return false; return *a == *small; }
int lr_http_read(char *text, size_t len, lr_request *q) {
    const char *size = NULL, *pieces = NULL;
    const struct { const char *name, **value; } known[] = { { "host", &q->host }, { "origin", &q->origin }, { "cookie", &q->cookie }, { "content-type", &q->type }, { "x-life-raft", &q->mark },
        { "x-life-raft-token", &q->token }, { "if-none-match", &q->known_etag }, { "range", &q->range }, { "content-length", &size }, { "transfer-encoding", &pieces } };
    memset(q, 0, sizeof *q);
    int end = find_end(text, len);
    if (end <= 0) return end;
    /* From here on, every line ends with CR and LF, and the last one is empty. So no loop can run over the end. */
    char *p = text;
    q->method = p;
    while (*p >= 'A' && *p <= 'Z') p++;
    if (p - text > 10 || *p != ' ') return LR_HTTP_BAD;
    *p++ = 0;
    char *path = p;
    while ((unsigned char)*p > ' ') p++;
    if (p == path || *p != ' ') return LR_HTTP_BAD;
    if (p - path > 512) return LR_HTTP_TOO_LONG;
    *p++ = 0;
    path[strcspn(path, "?#")] = 0;
    q->path = path;
    if (strncmp(p, "HTTP/1.", 7) || (p[7] != '0' && p[7] != '1') || p[8] != '\r') return LR_HTTP_BAD;
    for (p += 10; *p != '\r'; p += 2) {
        char *name = p;
        while (name_letter(*p)) p++;
        if (p == name || *p != ':') return LR_HTTP_BAD;
        *p++ = 0;
        while (*p == ' ' || *p == '\t') p++;
        char *value = p;
        while (*p != '\r') p++;
        char *last = p;
        while (last > value && (last[-1] == ' ' || last[-1] == '\t')) last--;
        *last = 0;
        for (size_t i = 0; i < sizeof known / sizeof known[0]; i++) if (same_name(name, known[i].name)) {
            if (*known[i].value) return LR_HTTP_BAD;                    /* twice: which one would count? */
            *known[i].value = value;
        }
    }
    if (pieces) return LR_HTTP_BAD;                                     /* no browser sends a request without saying how long it is */
    if (size) {
        size_t digits = strspn(size, "0123456789");
        if (!digits || size[digits]) return LR_HTTP_BAD;
        q->length = digits > 9 ? 999999999u : (size_t)strtoul(size, NULL, 10);
    }
    return end;
}
