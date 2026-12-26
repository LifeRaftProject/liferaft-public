/* The guests' message board. Each message is a record of its own, so a loss of power during a write costs at most that
   one message. Only a short note about each stays in memory; names and texts are read when a page asks for them.
   What phone wrote what is kept in memory only, never stored and never shown. */
#pragma once
#include "lr_base.h"

#define LR_MESSAGES 48                 /* places. The oldest goes when a new one needs room. */
#define LR_MESSAGE_NAME 24             /* characters */
#define LR_MESSAGE_NAME_BYTES 72
#define LR_MESSAGE_TEXT 400            /* characters at most. The owner may allow fewer. */
#define LR_MESSAGE_TEXT_BYTES 800
#define LR_MESSAGE_WAITING 16          /* messages that may wait for the owner's yes */
#define LR_MESSAGE_PAGE 10             /* messages in one answer */

typedef enum { LR_BOARD_CLOSED, LR_BOARD_READ_ONLY, LR_BOARD_OPEN } lr_board_mode;
typedef enum { LR_MSG_VISIBLE, LR_MSG_WAITING, LR_MSG_HIDDEN } lr_message_state;
extern const char *const LR_BOARD_MODES[];     /* "off", "read_only", "on" */
extern const char *const LR_MESSAGE_STATES[];  /* "visible", "waiting", "hidden" */
extern const char *const LR_CATEGORIES[];

typedef struct { uint8_t mode, approve; uint16_t hours, letters; } lr_message_rules;
typedef struct { uint32_t seq, posted, parent; uint8_t category, state, reports, spare; } lr_message_head; /* seq 0: the place is free */

typedef struct { uint32_t phone, stamp; uint16_t tokens; } lr_bucket;
typedef struct {
    const lr_platform *p;
    lr_message_rules rules;
    lr_message_head heads[LR_MESSAGES];
    uint32_t sender[LR_MESSAGES];              /* the phone, while the Mini runs */
    uint32_t next;                             /* the next number */
    uint32_t stopped[8]; uint8_t stopped_next;
    lr_bucket posting[16], reporting[16], all;
    struct { uint32_t phone, seq; } reported[32]; uint8_t reported_next;
} lr_messages;

typedef enum { LR_POSTED, LR_POST_CLOSED, LR_POST_STOPPED, LR_POST_SLOW, LR_POST_FULL, LR_POST_NOT_FOUND, LR_POST_NOT_STORED } lr_post_result;

void lr_messages_open(lr_messages *m, const lr_platform *p);
bool lr_messages_set_rules(lr_messages *m, const lr_message_rules *wish);
bool lr_messages_rules_ok(const lr_message_rules *rules);
int lr_messages_find(const lr_messages *m, uint32_t seq);                              /* the place, or -1 */
/* Whether a phone may see it: visible, not too old, and not a reply to a hidden one. The owner sees all that isn't too old. */
bool lr_messages_shown(const lr_messages *m, int at, uint32_t now, bool owner);
/* Places of the newest shown messages with a number below "before" (0: from the newest). "more" says whether older ones exist. */
int lr_messages_page(const lr_messages *m, uint32_t before, bool owner, uint32_t now, int *places, int most, bool *more);
/* name holds LR_MESSAGE_NAME_BYTES + 1, text LR_MESSAGE_TEXT_BYTES + 1 */
bool lr_messages_read(const lr_messages *m, int at, char *name, char *text);
/* A phone's bucket of tries: "most" in a row, then one every "every" seconds. A new phone takes the longest unused of the 16. */
void lr_bucket_fill(lr_bucket *b, uint32_t now, uint16_t most, uint32_t every);
lr_bucket *lr_bucket_of(lr_bucket list[16], uint32_t phone, uint32_t now, uint16_t most, uint32_t every);
/* The name and text must already be checked. parent 0: not a reply. */
lr_post_result lr_messages_post(lr_messages *m, uint32_t phone, uint32_t now, uint32_t parent, uint8_t category, const char *name, const char *text, uint32_t *seq, uint32_t *wait);
lr_post_result lr_messages_report(lr_messages *m, uint32_t phone, uint32_t now, uint32_t seq, uint32_t *wait);
bool lr_messages_set_state(lr_messages *m, int at, uint8_t state);
bool lr_messages_remove(lr_messages *m, int at);                                        /* with its replies */
bool lr_messages_clear(lr_messages *m);
bool lr_messages_stop_sender(lr_messages *m, int at);                                   /* false when the phone isn't known */
bool lr_messages_stopped(const lr_messages *m, uint32_t phone);
/* Removes one message that is too old, or notes the time on one that had none. True when it did something. */
bool lr_messages_tidy(lr_messages *m, uint32_t now);
int lr_messages_count(const lr_messages *m, lr_message_state state);
int lr_messages_reported(const lr_messages *m);
