/* One content package that the owner's phone sends to the card, as a .lrpack file: "LRPACK01", the sizes of the manifest
   and of its signature (4 bytes each, lowest first), the manifest, the signature, then every file in the manifest's order.
   It is written to the folder ".incoming", so a cut-off upload goes on where it stopped, also after a restart. Nothing of
   it shows anywhere until every file has been read back from the card and matched against the manifest. */
#pragma once
#include "lr_packages.h"

#define LR_PACK_HEAD 16
#define LR_PACK_MOST (2 * 1024 * 1024)       /* one request */
#define LR_PACK_SPARE (16u * 1024 * 1024)    /* always left free on the card */

typedef enum { LR_IN_NONE, LR_IN_PARTIAL, LR_IN_CHECKING, LR_IN_DAMAGED } lr_incoming_state;
extern const char *const LR_INCOMING_STATES[];
typedef enum { LR_IN_IDLE, LR_IN_WORKING, LR_IN_TAKEN, LR_IN_BAD } lr_incoming_news;
typedef struct {
    lr_packages *packages;
    lr_package one;                          /* what the manifest promises */
    lr_incoming_state state;
    uint64_t total, received;
    uint32_t head;                           /* the bytes before the first file */
    /* while a request streams */
    bool streaming;
    uint64_t offset; size_t length;          /* where this request starts, and how long it is */
    uint8_t *start; size_t have, want;       /* the head, until it is all here */
    FILE *file; int at; uint32_t inside;     /* the file being written, and how much of it is there */
    const char *error; int status;
    lr_check check; int checked;
} lr_incoming;

void lr_incoming_open(lr_incoming *in, lr_packages *k);
void lr_incoming_read(lr_incoming *in);      /* what the card holds from before */
void lr_incoming_close(lr_incoming *in);     /* forgets; the files stay */
bool lr_incoming_begin(lr_incoming *in, uint64_t offset, size_t length);   /* false: see error and status */
bool lr_incoming_data(lr_incoming *in, const uint8_t *data, size_t len);   /* false: stop taking more */
void lr_incoming_end(lr_incoming *in);
lr_incoming_news lr_incoming_step(lr_incoming *in, size_t budget);         /* reads back up to budget bytes */
bool lr_incoming_discard(lr_incoming *in);
