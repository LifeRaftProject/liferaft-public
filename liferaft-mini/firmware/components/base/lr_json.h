/* A strict JSON reader with a fixed number of tokens. It never changes the text. */
#pragma once
#include "lr_base.h"

typedef enum { LR_J_OBJECT, LR_J_ARRAY, LR_J_STRING, LR_J_NUMBER, LR_J_TRUE, LR_J_FALSE, LR_J_NULL } lr_json_type;
typedef struct { uint8_t type; bool escaped; uint16_t count; uint32_t start, end, next; } lr_token;
typedef struct { const char *text; lr_token *tokens; uint32_t used, cap; } lr_json;

/* Whole text, valid UTF-8, at most 8 levels deep, no key twice. */
bool lr_json_parse(lr_json *j, const char *text, size_t len, lr_token *tokens, uint32_t cap);
int lr_json_get(const lr_json *j, int object, const char *key);            /* token, or -1 */
bool lr_json_is(const lr_json *j, int token, lr_json_type type);
bool lr_json_key(const lr_json *j, int token, const char *key);
int lr_json_string(const lr_json *j, int token, char *out, size_t cap);    /* length, or -1 */
bool lr_json_integer(const lr_json *j, int token, int64_t *out);

/* Reads an object field by field and remembers the first field with a problem. */
typedef struct { const lr_json *j; int object; const char *prefix; char field[41]; bool bad; unsigned seen; } lr_reader;
void lr_read_begin(lr_reader *r, const lr_json *j, int object, const char *prefix);
void lr_read_bad(lr_reader *r, const char *name);
bool lr_read_text(lr_reader *r, const char *name, char *out, size_t cap, size_t least, size_t most); /* characters */
bool lr_read_int(lr_reader *r, const char *name, int64_t least, int64_t most, int64_t *out);
bool lr_read_time(lr_reader *r, const char *name, uint32_t *out);            /* null becomes 0 */
bool lr_read_nullable(lr_reader *r, const char *name, char *out, size_t cap); /* null becomes empty */
bool lr_read_bool(lr_reader *r, const char *name, bool *out);
int lr_read_choice(lr_reader *r, const char *name, const char *const *choices); /* index, or -1 */
int lr_read_part(lr_reader *r, const char *name, lr_json_type type);
bool lr_read_has(lr_reader *r, const char *name);
bool lr_read_end(lr_reader *r);                                              /* false when a field is unknown or bad */

/* Copies {"en":"…","es":"…"} in a checked, normal form. False when it doesn't fit the format. */
bool lr_json_languages(const lr_json *j, int token, size_t most, lr_buf *out);
