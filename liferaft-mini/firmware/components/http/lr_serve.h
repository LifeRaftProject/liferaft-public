/* Serves all phones at the same time, from one task. Nothing in here waits for a phone, so no phone can make the others wait.
   A connection brings one request and ends after the answer: there are few places, and phones like to keep them. The same code
   runs on the chip and in the tests on a computer. */
#pragma once
#include <stdatomic.h>
#include "lr_http.h"

#define LR_PLACES 16                                    /* connections at the same time, for both networks together */
#define LR_DOWNLOADS 4                                  /* files from the card at the same time */

/* One file on its way from the card to a phone. */
typedef struct { _Atomic int state; uint32_t phone, offset; size_t want, got; char *path, *data; void *file; } lr_card_job;

typedef struct {
    lr_app *app;
    void (*lock)(void), (*unlock)(void);                /* around every use of the app */
    uint32_t (*ms)(void);                               /* a clock in thousandths of a second. It may turn over. */
    bool (*roomy)(void);                                /* is there memory for another answer? */
    void (*after)(lr_after what);                       /* the answer has left, now this has to follow */
    void (*read_card)(lr_card_job *job);                /* has lr_serve_read done by another task, because a card can be slow */
    int most[2], most_per_phone;                        /* connections for each network and for one phone. 0: no limit for a phone */
} lr_serve_setup;

typedef struct {
    int fd;
    uint8_t at, net;                                    /* what it waits for, see lr_serve.c */
    bool plain, writes, refused, loaded, starved;
    lr_after after;
    uint32_t phone, since, moved, starved_at;           /* since: the start of what it does now. moved: the last progress */
    char *in; size_t got, want;                         /* what has come of the request or of its body */
    lr_answer *answer;                                  /* until it can be sent */
    char *head; size_t head_len;
    const char *next, *more; size_t left, more_left, total;   /* next goes out now, then more */
    lr_buf body;
    lr_card_job *job; size_t file_left;
} lr_place;

typedef struct {
    lr_serve_setup set;
    lr_place places[LR_PLACES];
    lr_card_job jobs[LR_DOWNLOADS];
    int listener[2], turn;
    _Atomic int offered[2];
    _Atomic bool open[2], stopping[2];
    uint32_t now, full_at[2], stop_at[2];
    bool full[2], stop_seen[2];
    lr_answer answer;                                   /* the one that is being made */
    char in[LR_HTTP_MOST + 1];
} lr_serve;

void lr_serve_open(lr_serve *s, const lr_serve_setup *setup);
void lr_serve_round(lr_serve *s, uint32_t wait);        /* does what there is to do, or waits for it, at most this long */
void lr_serve_read(lr_card_job *job);                   /* for the task that reads from the card */
/* From any task */
void lr_serve_listen(lr_serve *s, lr_net net, int fd);  /* takes over a socket that listens and doesn't block */
void lr_serve_stop(lr_serve *s, lr_net net);            /* no new phones. Answers on their way have ten seconds. */
bool lr_serve_is_open(const lr_serve *s, lr_net net);   /* false once the last connection is closed */
int lr_serve_downloads(const lr_serve *s);              /* while there are any, the card must stay */
