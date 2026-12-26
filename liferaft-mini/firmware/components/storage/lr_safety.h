/* "Are you OK?": a guest's phone says that its person is safe or needs help, and only the owner sees it. A phone makes up
   a token of its own, so that its next answer takes the place of the last one; the token says nothing about the phone and
   is never shown. Each answer is a record of its own, so a loss of power during a write costs at most that one. */
#pragma once
#include "lr_base.h"
#include "lr_messages.h"               /* how fast a phone may post */

#define LR_SAFETY 32                   /* places. The oldest "ok" goes first when a new one needs room. */
#define LR_SAFETY_DAYS 7               /* then an answer is forgotten */
#define LR_SAFETY_NAME 24              /* characters */
#define LR_SAFETY_NAME_BYTES 72
#define LR_SAFETY_NOTE 120             /* characters */
#define LR_SAFETY_NOTE_BYTES 360
#define LR_SAFETY_TOKEN 16             /* bytes */

typedef enum { LR_SAFE, LR_NEEDS_HELP } lr_safety_status;
extern const char *const LR_SAFETY_STATUSES[]; /* "ok", "help" */

typedef struct { uint32_t seq, time; uint8_t status, token[LR_SAFETY_TOKEN]; } lr_safety_head; /* seq 0: the place is free */

typedef struct {
    const lr_platform *p;
    bool on;                           /* on unless the owner turns it off */
    lr_safety_head heads[LR_SAFETY];
    uint32_t next;
    lr_bucket posting[16], all;
} lr_safety;

void lr_safety_open(lr_safety *s, const lr_platform *p);
bool lr_safety_set(lr_safety *s, bool on);
/* The name and note must already be checked. The note may be empty. LR_POST_CLOSED when turned off. */
lr_post_result lr_safety_post(lr_safety *s, uint32_t phone, uint32_t now, const uint8_t *token, uint8_t status, const char *name, const char *note, uint32_t *wait);
int lr_safety_find(const lr_safety *s, uint32_t seq);                                    /* the place, or -1 */
/* Places of the answers that aren't too old, newest first. */
int lr_safety_list(const lr_safety *s, uint32_t now, int places[LR_SAFETY]);
/* name holds LR_SAFETY_NAME_BYTES + 1, note LR_SAFETY_NOTE_BYTES + 1 */
bool lr_safety_read(const lr_safety *s, int at, char *name, char *note);
bool lr_safety_remove(lr_safety *s, int at);
bool lr_safety_clear(lr_safety *s);
/* Removes one answer that is too old, or notes the time on one that had none. True when it did something. */
bool lr_safety_tidy(lr_safety *s, uint32_t now);
int lr_safety_count(const lr_safety *s, uint8_t status, uint32_t now);
