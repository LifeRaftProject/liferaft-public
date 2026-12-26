/* Decides about every request. The transport (the ESP32's web server, or the test server on a computer) only moves bytes. */
#pragma once
#include "lr_assets.h"
#include "lr_auth.h"
#include "lr_incoming.h"
#include "lr_messages.h"
#include "lr_packages.h"
#include "lr_desk.h"
#include "lr_power.h"
#include "lr_safety.h"
#include "lr_update.h"

#define LR_BODY_MOST 65536
#define LR_HOME "http://liferaft/"
/* A Mini without a button opens the owner network when it is plugged in three times, each time for less than ten seconds. */
#define LR_QUICK_STARTS 3
#define LR_QUICK_SECONDS 10

typedef enum { LR_NET_GUEST, LR_NET_OWNER } lr_net;
typedef struct {
    lr_net net;
    const char *method, *path;          /* path without the part after "?" */
    size_t length;                      /* announced length of the body */
    const char *host, *origin, *cookie, *type, *mark, *token, *known_etag, *range;   /* headers, or NULL */
    uint32_t from;                      /* the phone's address, 0 when unknown. Only the message board uses it, and keeps it in memory only. */
} lr_request;

typedef enum { LR_AFTER_NOTHING, LR_AFTER_RESTART, LR_AFTER_GUEST_MODE } lr_after;
/* What has to be remembered of a request while its body is still coming. Others are answered in the meantime. */
typedef struct { int route, session; uint8_t session_id[32]; char id[41]; uint32_t from; } lr_pending;
typedef struct {
    int status;
    const char *type, *csp, *cache;
    char etag[24], location[40], cookie[160], range[64], allow_retry[12], name[100];
    lr_buf body;                        /* either this */
    const lr_asset *asset;              /* or a built-in file */
    char file[320]; uint32_t offset, length;   /* or a file on the card */
    lr_after after;
    lr_pending pending;
} lr_answer;

typedef enum { LR_ANSWERED, LR_WANTS_BODY, LR_WANTS_UPDATE } lr_plan;

typedef struct {
    const lr_platform *p;
    lr_store store;
    lr_messages board;
    lr_safety safety;
    lr_desk desk;
    lr_auth auth;
    lr_packages packages;
    lr_incoming incoming;
    enum { LR_STREAM_NONE, LR_STREAM_UPDATE, LR_STREAM_PACKAGE } stream;   /* what the upload in progress is */
    lr_power_state power;
    char boot[9];
    bool maintained;                              /* the owner Wi-Fi has opened by itself for this time */
    int64_t time_base; int time_quality;          /* 0 unknown, 1 estimated, 2 set */
    bool owner_open, counting; uint32_t owner_last;
    struct { bool done, passed; uint32_t at; lr_buf json; } selftest;
    struct { enum { LR_UP_NONE, LR_UP_RECEIVING, LR_UP_READY, LR_UP_TRIAL } state; char version[33]; uint8_t head[LR_UPDATE_HEAD]; size_t got, total; bool begun; const char *error; int status; } update;
    lr_card_state card;
    const char *extra_host;                       /* tests only */
    char deployment[20];
} lr_app;

bool lr_app_open(lr_app *a, const lr_platform *p, const uint8_t *publisher_key);
void lr_app_close(lr_app *a);
uint32_t lr_app_time(const lr_app *a);            /* 0 when unknown */

/* One request: begin, then the body or the upload if asked for, with the same answer, then send it, free it, and act on
   "after". Several requests may be on their way at the same time, but only one upload: an update file or a package. */
lr_plan lr_app_begin(lr_app *a, const lr_request *q, lr_answer *out);
void lr_app_body(lr_app *a, const char *body, size_t len, lr_answer *out);
bool lr_app_update_data(lr_app *a, const uint8_t *data, size_t len);     /* false: stop reading, then call end */
void lr_app_update_end(lr_app *a, bool complete, lr_answer *out);
void lr_app_too_busy(lr_answer *out, uint32_t retry);
void lr_app_unreadable(lr_answer *out, bool too_long);                   /* for a request that breaks the rules of HTTP */
void lr_answer_free(lr_answer *out);

/* From the device's main loop */
bool lr_app_background(lr_app *a);                /* card changes, package checks and arrivals; true while there is more */
lr_power_wish lr_app_power(lr_app *a);
void lr_app_open_owner_network(lr_app *a);
void lr_app_close_owner_network(lr_app *a);
bool lr_app_conserve(lr_app *a);                  /* the five second press */
void lr_app_update_result(lr_app *a, bool works); /* after the first start of a new version */
bool lr_app_selftest(lr_app *a);
/* One line from USB. Writes one line back, without the line end. */
void lr_app_serial(lr_app *a, const char *line, const char *network, lr_buf *out);
void lr_app_hello(lr_app *a, const char *network, lr_buf *out);
