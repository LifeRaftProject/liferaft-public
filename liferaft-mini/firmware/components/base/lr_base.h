/* Shared by every part of the Mini. Plain C, no ESP32 calls: the same code runs in the tests on a computer. */
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define LR_PRODUCT "Life Raft Mini"
#define LR_PROJECT "liferaft-mini"

/* ---- Memory. The device takes it from the large outside memory. ---- */
void *lr_alloc(size_t size);                 /* zeroed, or NULL */
void lr_free(void *memory);
void lr_wipe(void *memory, size_t size);     /* never optimized away */

/* ---- Text that grows up to a limit. A failure sticks, so one check at the end is enough. ---- */
typedef struct { char *data; size_t len, cap, max; bool failed; } lr_buf;
void lr_buf_init(lr_buf *b, size_t max);
void lr_buf_free(lr_buf *b);                 /* wipes first */
void lr_putn(lr_buf *b, const char *text, size_t len);
void lr_put(lr_buf *b, const char *text);
void lr_putf(lr_buf *b, const char *format, ...) __attribute__((format(printf, 2, 3)));
void lr_put_text(lr_buf *b, const char *text);          /* a JSON string with quotes */
void lr_put_text_or_null(lr_buf *b, const char *text);  /* empty becomes null */
void lr_put_time(lr_buf *b, uint32_t unix_time);        /* 0 becomes null */

/* ---- Small helpers ---- */
bool lr_copy(char *out, size_t cap, const char *text);  /* false and empty when it doesn't fit */
void lr_hex(char *out, const uint8_t *bytes, size_t len);
bool lr_unhex(uint8_t *out, size_t len, const char *text);
uint32_t lr_crc32(const void *data, size_t len);
size_t lr_utf8_count(const char *text);                 /* characters, not bytes */
bool lr_same(const void *a, const void *b, size_t len); /* constant time */
bool lr_version_ok(const char *v);
int lr_version_compare(const char *a, const char *b);   /* both must be valid */
bool lr_package_id_ok(const char *id);
bool lr_file_path_ok(const char *path);

/* ---- What the device layer gives to the rest ---- */
typedef enum { LR_CARD_NONE, LR_CARD_OK, LR_CARD_ERROR } lr_card_state;
typedef enum { LR_CHECK_PASS, LR_CHECK_FAIL, LR_CHECK_WARN, LR_CHECK_NONE } lr_check_result;
typedef enum { LR_UPDATE_OK, LR_UPDATE_DAMAGED, LR_UPDATE_BAD_SIGNATURE, LR_UPDATE_STORAGE } lr_update_result;

typedef struct lr_platform {
    void *ctx;
    const char *board, *version, *start_reason, *address;   /* address: the Mini's own, "192.168.219.1" */
    bool card_slot, update_slots, button;                 /* without a button, plugging in takes its place */
    char card_root[128];                                  /* folder that holds "liferaft/packages" */
    void (*random)(void *ctx, uint8_t *out, size_t len);
    uint32_t (*uptime)(void *ctx);                        /* seconds since the start */
    uint32_t (*kept_time)(void *ctx);                     /* time that survived a restart, or 0 */
    void (*set_time)(void *ctx, uint32_t unix_time);
    int (*load)(void *ctx, const char *key, void *out, size_t cap);   /* length, or -1 */
    bool (*save)(void *ctx, const char *key, const void *data, size_t len); /* len 0 removes the key */
    bool (*erase_all)(void *ctx);
    lr_card_state (*card)(void *ctx);
    bool (*card_space)(void *ctx, uint64_t *total, uint64_t *available);
    void (*memory)(void *ctx, uint32_t *available, uint32_t *lowest, uint32_t *outside);
    bool (*update_begin)(void *ctx, size_t size);
    bool (*update_write)(void *ctx, const void *data, size_t len);
    lr_update_result (*update_end)(void *ctx);
    void (*update_cancel)(void *ctx);
    bool (*update_start)(void *ctx);                      /* the next start uses the new version */
    lr_check_result (*check)(void *ctx, const char *id, char *detail, size_t cap);
    void (*yield)(void *ctx);                             /* called during long calculations */
} lr_platform;
