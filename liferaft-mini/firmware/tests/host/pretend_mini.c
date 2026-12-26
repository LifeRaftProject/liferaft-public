/* The firmware's own decisions and its own web server, on a computer. For tests only, and only on 127.0.0.1.
     pretend_mini GUEST_PORT OWNER_PORT STATE_FOLDER CARD_FOLDER
   Lines on the standard input: restart, card ok|none|error, owner, facts. Every line is answered with "ok".
   LR_SMALL=1 gives every connection as little room for data on its way as the chip has. LR_ROOM=3 pretends that memory is short as
   soon as three requests are being answered. LR_LAG=50 makes every look at the card take 50 thousandths of a second. */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/random.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include "lr_app.h"
#include "lr_board.h"
#include "lr_serve.h"

static struct { char state[200]; time_t started; lr_card_state card; bool ready; size_t update; } H;
static void h_random(void *c, uint8_t *out, size_t len) { (void)c; if (getrandom(out, len, 0) != (ssize_t)len) abort(); }
static uint32_t h_uptime(void *c) { (void)c; return (uint32_t)(time(NULL) - H.started); }
static void key_path(char *out, size_t cap, const char *key) { snprintf(out, cap, "%s/%s", H.state, key); }
static int h_load(void *c, const char *key, void *out, size_t cap) { (void)c; char p[300]; key_path(p, sizeof p, key); FILE *f = fopen(p, "rb"); if (!f) return -1; int n = (int)fread(out, 1, cap, f); char more; bool longer = fread(&more, 1, 1, f) == 1; fclose(f); return longer ? -1 : n; }
static bool h_save(void *c, const char *key, const void *data, size_t len) { (void)c; char p[300]; key_path(p, sizeof p, key); if (!len) return !unlink(p) || errno == ENOENT; FILE *f = fopen(p, "wb"); if (!f) return false; bool ok = fwrite(data, 1, len, f) == len; return !fclose(f) && ok; }
static bool h_erase(void *c) { static const char *const keys[] = { "config", "approved", "log", "tries", "reopen", "trial", "test", "notice0", "notice1", "notice2", "notice3", "notice4", "notice5", "notice6", "notice7", "board", "hours", "home", "safety" }; for (size_t i = 0; i < sizeof keys / sizeof *keys; i++) h_save(c, keys[i], NULL, 0); for (int i = 0; i < LR_MESSAGES; i++) { char name[16]; snprintf(name, sizeof name, "msg%02d", i); h_save(c, name, NULL, 0); } for (int i = 0; i < LR_SAFETY; i++) { char name[16]; snprintf(name, sizeof name, "sf%02d", i); h_save(c, name, NULL, 0); } for (int i = 0; i < LR_SUPPLIES; i++) { char name[16]; snprintf(name, sizeof name, "su%02d", i); h_save(c, name, NULL, 0); } for (int i = 0; i < LR_NOTES; i++) { char name[16]; snprintf(name, sizeof name, "nt%02d", i); h_save(c, name, NULL, 0); } return true; }
static lr_card_state h_card(void *c) { (void)c; return H.card; }
static bool h_space(void *c, uint64_t *t, uint64_t *l) { (void)c; *t = 31914983424u; *l = 31000000000u; return true; }
static void h_memory(void *c, uint32_t *a, uint32_t *b, uint32_t *d) { (void)c; *a = *b = *d = 0; }
static bool h_ub(void *c, size_t n) { (void)c; (void)n; H.update = 0; H.ready = false; return true; }
static bool h_uw(void *c, const void *d, size_t n) { (void)c; (void)d; H.update += n; return true; }
static lr_update_result h_ue(void *c) { (void)c; H.ready = true; return LR_UPDATE_OK; }        /* no signature check here: the chip's code does that */
static void h_uc(void *c) { (void)c; H.ready = false; }
static bool h_us(void *c) { (void)c; return H.ready; }
static lr_check_result h_check(void *c, const char *id, char *d, size_t cap) { (void)c; (void)id; snprintf(d, cap, "pretend"); return LR_CHECK_NONE; }

static lr_platform P = { .board = LR_BOARD_ID, .address = LR_ADDRESS, .version = LR_VERSION, .start_reason = "power", .card_slot = true, .update_slots = true, .button = true, .random = h_random, .uptime = h_uptime, .load = h_load, .save = h_save, .erase_all = h_erase, .card = h_card, .card_space = h_space, .memory = h_memory, .update_begin = h_ub, .update_write = h_uw, .update_end = h_ue, .update_cancel = h_uc, .update_start = h_us, .check = h_check };
static lr_app A;
static void open_app(void) { H.started = time(NULL); if (!lr_app_open(&A, &P, LR_PUBLISHER_KEY)) { fputs("can't start\n", stderr); exit(1); } A.extra_host = "127.0.0.1"; if (A.store.config.provisioned) lr_app_open_owner_network(&A); }

/* ---- The chip's part around the web server ---- */
static lr_serve web;
static lr_after after;
static int room, lag;
static void nothing(void) { }
static uint32_t ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (uint32_t)((uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000) + 0xFFFF0000u; }   /* turns over after a minute */
static int served(void) { int n = 0; for (int i = 0; i < LR_PLACES; i++) n += web.places[i].at > 2; return n; }
static bool roomy(void) { return !room || served() < room; }
static void note(lr_after what) { after = what; }
static void *slow_card(void *job) { usleep((useconds_t)lag * 1000); lr_serve_read(job); return NULL; }
static void read_card(lr_card_job *job) { pthread_t t; if (!lag) lr_serve_read(job); else if (pthread_create(&t, NULL, slow_card, job)) abort(); else pthread_detach(t); }
static int listen_on(int port) {
    int s = socket(AF_INET, SOCK_STREAM, 0), one = 1, small = 2880;
    struct sockaddr_in at = { .sin_family = AF_INET, .sin_port = htons((uint16_t)port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    if (getenv("LR_SMALL")) setsockopt(s, SOL_SOCKET, SO_SNDBUF, &small, sizeof small);
    if (bind(s, (struct sockaddr *)&at, sizeof at) || listen(s, 32) || fcntl(s, F_SETFL, O_NONBLOCK)) { perror("listen"); exit(1); }
    return s;
}
/* The guests' network is always there, the owner's only when it would be on the air. */
static bool net_on[2];
static void networks(const int door[2]) {
    for (int n = 0; n < 2; n++) {
        bool wish = n == LR_NET_GUEST || A.owner_open || !A.store.config.provisioned;
        if (wish && !net_on[n]) { if (lr_serve_is_open(&web, n)) continue; lr_serve_listen(&web, n, dup(door[n])); net_on[n] = true; }
        if (!wish && net_on[n]) { lr_serve_stop(&web, n); net_on[n] = false; }
        if (!net_on[n]) { int s = accept(door[n], NULL, NULL); if (s >= 0) close(s); }
    }
}
static void restart_sim(const lr_serve_setup *setup) {
    for (int n = 0; n < 2; n++) lr_serve_stop(&web, n);
    while (lr_serve_is_open(&web, 0) || lr_serve_is_open(&web, 1) || lr_serve_downloads(&web)) lr_serve_round(&web, 20);
    net_on[0] = net_on[1] = false;
    lr_app_close(&A);
    open_app();
    lr_serve_open(&web, setup);
}
int main(int argc, char **argv) {
    if (argc != 5) return 2;
    setvbuf(stdout, NULL, _IOLBF, 0);
    snprintf(H.state, sizeof H.state, "%s", argv[3]);
    snprintf(P.card_root, sizeof P.card_root, "%s", argv[4]);
    H.card = LR_CARD_OK;
    open_app();
    room = getenv("LR_ROOM") ? atoi(getenv("LR_ROOM")) : 0;
    lag = getenv("LR_LAG") ? atoi(getenv("LR_LAG")) : 0;
    int per_phone = getenv("LR_PER_PHONE") ? atoi(getenv("LR_PER_PHONE")) : 0;
    const int door[2] = { listen_on(atoi(argv[1])), listen_on(atoi(argv[2])) };
    const lr_serve_setup setup = { .app = &A, .lock = nothing, .unlock = nothing, .ms = ms, .roomy = roomy, .after = note, .read_card = read_card, .most = { 13, 13 }, .most_per_phone = per_phone };
    lr_serve_open(&web, &setup);
    puts("ready");
    for (;;) {
        bool more = lr_app_background(&A);
        lr_app_power(&A);
        networks(door);
        lr_serve_round(&web, more ? 0 : 50);
        if (after == LR_AFTER_RESTART) restart_sim(&setup);
        if (after == LR_AFTER_GUEST_MODE) lr_app_close_owner_network(&A);
        after = LR_AFTER_NOTHING;
        struct pollfd typed = { 0, POLLIN, 0 };
        if (poll(&typed, 1, 0) > 0) {
            char line[200];
            if (!fgets(line, sizeof line, stdin)) break;
            line[strcspn(line, "\r\n")] = 0;
            if (!strcmp(line, "restart")) restart_sim(&setup);
            else if (!strncmp(line, "card ", 5)) H.card = !strcmp(line + 5, "ok") ? LR_CARD_OK : !strcmp(line + 5, "none") ? LR_CARD_NONE : LR_CARD_ERROR, lr_app_background(&A);
            else if (!strcmp(line, "owner")) lr_app_open_owner_network(&A);
            else if (!strcmp(line, "facts")) { printf("places"); for (int i = 0; i < LR_PLACES; i++) printf(" %d", web.places[i].at); printf(" downloads %d\n", lr_serve_downloads(&web)); }
            else { lr_buf b; lr_buf_init(&b, 2000); lr_app_serial(&A, line, A.owner_open ? "owner" : "guest", &b); if (b.data) puts(b.data); lr_buf_free(&b); }
            puts("ok");
        }
    }
    /* Nothing may be left behind: the memory check at the end would tell. */
    for (int n = 0; n < 2; n++) lr_serve_stop(&web, n);
    while (lr_serve_is_open(&web, 0) || lr_serve_is_open(&web, 1) || lr_serve_downloads(&web)) lr_serve_round(&web, 20);
    lr_app_close(&A);
    return 0;
}
