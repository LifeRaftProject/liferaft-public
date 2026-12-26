#include "lr_serve.h"
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#ifdef ESP_PLATFORM
#include "lwip/sockets.h"
#define WAIT_FOR lwip_select                            /* the usual one goes through the file system and needs memory each time */
#else
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/select.h>
#include <sys/socket.h>
#define WAIT_FOR select
#endif

/* What a connection does.  HEAD: its request is still coming, or nothing has come yet.  LINE: the request is here and waits for its
   turn.  BODY, UPDATE: more for the owner's part is coming.  REST: a refused request, whose rest is read and thrown away: a phone
   that is still sending may never see the answer.  CARD: the first piece of a file is being read.  SEND: the answer goes out.
   BYE: everything is out, and the phone closes its side once it has got it all. */
enum { FREE, HEAD, LINE, BODY, UPDATE, REST, CARD, SEND, BYE };
enum { NO_JOB, ASKED, READY, LEFT_ALONE };
/* Thousandths of a second */
enum { SILENT_MOST = 60000, HEAD_MOST = 10000, BODY_MOST = 15000, IDLE_MOST = 15000, REST_MOST = 30000, STOP_MOST = 10000, STUCK = 5000, PATIENCE = 1000, PAUSE = 20 };
/* Bytes */
enum { PIECE = 8192, TURN = 8192, REST_BYTES = 4 * 1024 * 1024 };
enum { DOWNLOADS_PER_PHONE = 2 };

static uint32_t age(const lr_serve *s, uint32_t then) { return s->now - then; }
static void clock_now(lr_serve *s) { s->now = s->set.ms(); }
static bool later(void) { return errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR || errno == ENOMEM || errno == ENOBUFS; }
static void wipe_free(char **text, size_t len) { if (*text) { lr_wipe(*text, len); lr_free(*text); *text = NULL; } }

/* ---- Files from the card. Whoever sees the job last closes the file. ---- */
static void close_job(lr_card_job *j) {
    if (j->file) fclose(j->file);
    lr_free(j->path); lr_free(j->data);
    j->file = NULL; j->path = NULL; j->data = NULL;
    atomic_store(&j->state, NO_JOB);
}
void lr_serve_read(lr_card_job *j) {
    FILE *f = j->file;
    if (!f && (f = fopen(j->path, "rb")) && fseek(f, (long)j->offset, SEEK_SET)) { fclose(f); f = NULL; }
    j->file = f;
    j->got = f ? fread(j->data, 1, j->want, f) : 0;
    int was = ASKED;
    if (!atomic_compare_exchange_strong(&j->state, &was, READY)) close_job(j);
}
static void leave_job(lr_card_job *j) { int was = ASKED; if (!atomic_compare_exchange_strong(&j->state, &was, LEFT_ALONE)) close_job(j); }
static lr_card_job *new_job(lr_serve *s, uint32_t phone, const lr_answer *o) {
    lr_card_job *j = NULL;
    int same = 0;
    for (int i = 0; i < LR_DOWNLOADS; i++) if (atomic_load(&s->jobs[i].state) == NO_JOB) j = &s->jobs[i]; else same += s->jobs[i].phone == phone;
    if (!j || same >= DOWNLOADS_PER_PHONE) return NULL;
    j->path = lr_alloc(sizeof o->file); j->data = lr_alloc(PIECE);
    if (!j->path || !j->data) { close_job(j); return NULL; }
    memcpy(j->path, o->file, sizeof o->file);
    j->phone = phone; j->offset = o->offset; j->want = o->length < PIECE ? o->length : PIECE; j->got = 0;
    atomic_store(&j->state, ASKED);
    s->set.read_card(j);
    return j;
}
int lr_serve_downloads(const lr_serve *s) { int n = 0; for (int i = 0; i < LR_DOWNLOADS; i++) n += atomic_load(&s->jobs[i].state) != NO_JOB; return n; }

/* ---- The end of a connection ---- */
static void forget(lr_place *c) {                       /* everything except the connection itself */
    wipe_free(&c->in, c->got);
    wipe_free(&c->head, c->head_len);
    if (c->answer) { lr_answer_free(c->answer); lr_wipe(c->answer, sizeof *c->answer); lr_free(c->answer); c->answer = NULL; }
    lr_buf_free(&c->body);
    if (c->job) { leave_job(c->job); c->job = NULL; }
    c->left = c->more_left = c->file_left = c->got = 0;
}
static void follow(lr_serve *s, lr_place *c) { lr_after what = c->after; c->after = LR_AFTER_NOTHING; if (what != LR_AFTER_NOTHING) s->set.after(what); }
/* hard: forgets what the phone hasn't confirmed yet, which gives the memory back at once. Otherwise that still goes out. */
static void drop(lr_serve *s, lr_place *c, bool hard) {
    if (c->at == UPDATE && c->answer) { s->set.lock(); lr_app_update_end(s->set.app, false, c->answer); s->set.unlock(); }
    follow(s, c);
    forget(c);
    struct linger now = { 1, 0 };
    if (hard) setsockopt(c->fd, SOL_SOCKET, SO_LINGER, &now, sizeof now);
    close(c->fd);
    memset(c, 0, sizeof *c);
    c->fd = -1;
}
static void bye(lr_serve *s, lr_place *c) {
    follow(s, c);
    forget(c);
    shutdown(c->fd, SHUT_WR);
    c->at = BYE; c->since = c->moved = s->now;
}

/* ---- Answers ---- */
static void send_on(lr_serve *s, lr_place *c) {
    for (size_t turn = TURN; turn;) {                   /* then it's the others' turn */
        if (!c->left) {
            wipe_free(&c->head, c->head_len);
            if (c->more_left) { c->next = c->more; c->left = c->more_left; c->more_left = 0; }
            else if (c->job && c->file_left) {
                if (atomic_load(&c->job->state) == ASKED) return;            /* the card is still reading */
                if (c->loaded) { c->loaded = false; c->job->want = c->file_left < PIECE ? c->file_left : PIECE; atomic_store(&c->job->state, ASKED); s->set.read_card(c->job); continue; }
                if (c->job->got != c->job->want) { drop(s, c, true); return; }    /* the card is gone. A broken download is better than a wrong one. */
                c->loaded = true; c->next = c->job->data; c->left = c->job->got; c->file_left -= c->job->got;
            } else { bye(s, c); return; }
        }
        int n = (int)send(c->fd, c->next, c->left < turn ? c->left : turn, MSG_DONTWAIT | MSG_NOSIGNAL);
        if (n <= 0) {
            if (n < 0 && later()) { if (errno == ENOMEM || errno == ENOBUFS) { c->starved = true; c->starved_at = s->now; } }
            else drop(s, c, true);
            return;
        }
        c->next += n; c->left -= (size_t)n; turn -= (size_t)n; c->moved = s->now;
    }
}
/* From here on the answer belongs to the connection. */
static void say(lr_serve *s, lr_place *c, lr_answer *o) {
    size_t n = lr_http_head(o, true, s->in);
    c->head = n ? lr_alloc(n) : NULL;
    c->after = o->after;
    if (!c->head) { lr_answer_free(o); drop(s, c, true); return; }
    memcpy(c->head, s->in, n);
    lr_wipe(s->in, n);
    c->next = c->head; c->left = c->total = c->head_len = n;
    if (!c->plain && o->status != 304) {
        if (o->asset) { c->more = (const char *)lr_asset_bytes + o->asset->offset; c->more_left = o->asset->length; }
        else if (c->job) c->file_left = o->length;
        else { c->body = o->body; memset(&o->body, 0, sizeof o->body); c->more = c->body.data; c->more_left = c->body.len; }
        c->total += c->more_left + c->file_left;
    }
    lr_answer_free(o);
    c->at = SEND; c->since = c->moved = s->now;
    send_on(s, c);
}
static bool keep(lr_place *c, lr_answer *o) { c->answer = lr_alloc(sizeof *o); if (!c->answer) return false; *c->answer = *o; lr_wipe(o, sizeof *o); return true; }
static void take_back(lr_serve *s, lr_place *c) { s->answer = *c->answer; lr_wipe(c->answer, sizeof s->answer); lr_free(c->answer); c->answer = NULL; }
static void answer(lr_serve *s, lr_place *c, lr_answer *o) {
    if (o->file[0] && !c->plain) {
        c->job = new_job(s, c->phone, o);
        if (c->job && keep(c, o)) { c->at = CARD; c->since = c->moved = s->now; return; }
        if (c->job) { leave_job(c->job); c->job = NULL; }
        lr_answer_free(o);
        lr_app_too_busy(o, 10);
    }
    say(s, c, o);
}
static void card_done(lr_serve *s, lr_place *c) {
    int state = atomic_load(&c->job->state);
    if (state == ASKED) return;
    take_back(s, c);
    if (c->job->got != c->job->want) { leave_job(c->job); c->job = NULL; lr_answer_free(&s->answer); lr_app_too_busy(&s->answer, 5); }
    say(s, c, &s->answer);
}

/* ---- Requests ---- */
static void body_done(lr_serve *s, lr_place *c, bool complete) {
    take_back(s, c);
    s->set.lock(); lr_app_body(s->set.app, complete ? c->in : "", complete ? c->got : 0, &s->answer); s->set.unlock();
    clock_now(s);
    wipe_free(&c->in, c->got);
    answer(s, c, &s->answer);
}
static void update_done(lr_serve *s, lr_place *c) {
    take_back(s, c);
    s->set.lock(); lr_app_update_end(s->set.app, c->got == c->want, &s->answer); s->set.unlock();
    clock_now(s);
    c->at = SEND;
    answer(s, c, &s->answer);
}
static void update_piece(lr_serve *s, lr_place *c, const char *data, size_t len) {
    c->got += len; c->moved = s->now;
    if (len && !c->refused) {
        lr_app *a = s->set.app;
        s->set.lock();
        a->owner_last = a->p->uptime(a->p->ctx);
        bool more = lr_app_update_data(a, (const uint8_t *)data, len);
        s->set.unlock();
        clock_now(s);
        if (!more) { c->refused = true; c->since = s->now; }     /* the reason goes out once the phone has finished sending */
    }
    if (c->got >= c->want) update_done(s, c);
}
static void begin(lr_serve *s, lr_place *c, char *text, size_t got) {
    lr_answer *o = &s->answer;
    lr_request q;
    int head = lr_http_read(text, got, &q);
    if (head <= 0) { lr_app_unreadable(o, head == LR_HTTP_TOO_LONG); say(s, c, o); return; }
    q.net = (lr_net)c->net;
    q.from = c->phone;
    c->plain = !strcmp(q.method, "HEAD");
    s->set.lock(); lr_plan plan = lr_app_begin(s->set.app, &q, o); s->set.unlock();
    clock_now(s);
    c->since = c->moved = s->now;
    size_t early = got - (size_t)head;
    if (early > q.length) early = q.length;
    c->got = early; c->want = q.length;
    if (plan == LR_WANTS_BODY) {
        c->in = lr_alloc(q.length + 1);
        if (c->in && keep(c, o)) {
            memcpy(c->in, text + head, early);
            c->at = BODY;
            if (c->got == c->want) body_done(s, c, true);
            return;
        }
        lr_free(c->in); c->in = NULL;
        lr_app_too_busy(o, 10);
    } else if (plan == LR_WANTS_UPDATE) {
        c->refused = false;
        c->at = UPDATE;
        if (keep(c, o)) { c->got = 0; update_piece(s, c, text + head, early); return; }
        s->set.lock(); lr_app_update_end(s->set.app, false, o); s->set.unlock();
        lr_answer_free(o);
        lr_app_too_busy(o, 10);
        c->at = REST;
    }
    if (c->got < c->want && c->want - c->got <= REST_BYTES && keep(c, o)) { c->at = REST; return; }
    answer(s, c, o);
}
static int count(const lr_serve *s, int net, int from, int to) { int n = 0; for (int i = 0; i < LR_PLACES; i++) { const lr_place *c = &s->places[i]; n += c->at >= from && c->at <= to && (net < 0 || c->net == net); } return n; }
/* Requests begin in the order in which they came. One that writes waits while another one is writing. With little memory left, only
   one is answered at a time. */
static bool may_begin(const lr_serve *s, bool writes) { return !(writes && count(s, -1, BODY, UPDATE)) && (!count(s, -1, BODY, BYE) || s->set.roomy()); }
static void next_in_line(lr_serve *s) {
    for (;;) {
        lr_place *first = NULL;
        for (int i = 0; i < LR_PLACES; i++) { lr_place *c = &s->places[i]; if (c->at == LINE && (!first || age(s, c->since) > age(s, first->since)) && !(c->writes && count(s, -1, BODY, UPDATE))) first = c; }
        if (!first || !may_begin(s, first->writes)) return;
        char *text = first->in;
        size_t got = first->got;
        first->in = NULL;
        begin(s, first, text, got);
        wipe_free(&text, got);
    }
}
static void read_head(lr_serve *s, lr_place *c) {
    if (c->got) memcpy(s->in, c->in, c->got);
    int n = (int)recv(c->fd, s->in + c->got, LR_HTTP_MOST - c->got, MSG_DONTWAIT);
    if (n < 0 && later()) return;
    if (n <= 0) { drop(s, c, false); return; }
    if (!c->got) c->since = s->now;                     /* from its first byte on, a request has ten seconds */
    wipe_free(&c->in, c->got);
    c->got += (size_t)n; c->moved = s->now;
    if (lr_http_end(s->in, c->got)) {
        c->writes = strncmp(s->in, "GET ", 4) && strncmp(s->in, "HEAD ", 5) && strncmp(s->in, "DELETE /api/v1/admin/session ", 29);
        if (!count(s, -1, LINE, LINE) && may_begin(s, c->writes)) { size_t got = c->got; begin(s, c, s->in, got); lr_wipe(s->in, got); return; }
        c->at = LINE; c->since = s->now;
    }
    c->in = lr_alloc(c->got);
    if (!c->in) { c->got = 0; drop(s, c, true); return; }
    memcpy(c->in, s->in, c->got);
    lr_wipe(s->in, c->got);
}
static void read_on(lr_serve *s, lr_place *c) {
    size_t left = c->want - c->got;
    int n = (int)(c->at == BODY ? recv(c->fd, c->in + c->got, left, MSG_DONTWAIT) : recv(c->fd, s->in, left < sizeof s->in ? left : sizeof s->in, MSG_DONTWAIT));
    if (n < 0) { if (!later()) drop(s, c, true); return; }
    if (n && c->at == UPDATE) { update_piece(s, c, s->in, (size_t)n); return; }
    c->got += (size_t)n; c->moved = s->now;
    if (n && c->got < c->want) return;
    /* Everything is here, or the phone has stopped sending. Then it still gets an answer. */
    if (c->at == BODY) body_done(s, c, c->got == c->want);
    else if (c->at == UPDATE) update_done(s, c);
    else { take_back(s, c); answer(s, c, &s->answer); }
}
static void read_bye(lr_serve *s, lr_place *c) {
    for (int i = 0; i < 4; i++) {
        int n = (int)recv(c->fd, s->in, sizeof s->in, MSG_DONTWAIT);
        if (n > 0) continue;
        if (n == 0 || !later()) drop(s, c, false);
        return;
    }
}

/* ---- Who may stay ---- */
/* Gives up one connection of a network, or of one phone. First one that has its answer, then the one that has been silent for the
   longest time, then one that is stuck. A phone whose first packet got lost has a second to repeat it. False: all are busy.
   for_memory: only those that keep memory for something that doesn't move. */
static bool give_up_one(lr_serve *s, int net, uint32_t phone, bool for_memory) {
    lr_place *done = NULL, *silent = NULL, *stuck = NULL;
    for (int i = 0; i < LR_PLACES; i++) {
        lr_place *c = &s->places[i];
        if (c->at == FREE || (net >= 0 && c->net != net) || (phone && c->phone != phone)) continue;
        if (c->at == BYE) { if ((!for_memory || age(s, c->since) >= STUCK) && (!done || age(s, c->since) > age(s, done->since))) done = c; }
        else if (c->at == HEAD) { if (age(s, c->since) >= PATIENCE && (!for_memory || c->got) && (!silent || age(s, c->since) > age(s, silent->since))) silent = c; }
        else if (c->at != LINE && age(s, c->moved) >= STUCK && (!stuck || age(s, c->moved) > age(s, stuck->moved))) stuck = c;
    }
    if (done) drop(s, done, for_memory); else if (silent) drop(s, silent, false); else if (stuck) drop(s, stuck, true); else return false;
    return true;
}
static void let_in(lr_serve *s, int net) {               /* somebody is waiting at the door */
    for (bool sure = true;; sure = false) {
        lr_place *place = NULL;
        for (int i = 0; i < LR_PLACES && !place; i++) if (s->places[i].at == FREE) place = &s->places[i];
        if (!place || count(s, net, HEAD, BYE) >= s->set.most[net]) {
            if (!sure) return;
            if (!give_up_one(s, net, 0, false)) { s->full[net] = true; s->full_at[net] = s->now; return; }      /* it waits outside */
            continue;
        }
        struct sockaddr_in from;
        socklen_t size = sizeof from;
        int fd = accept(s->listener[net], (struct sockaddr *)&from, &size);
        if (fd < 0) return;
        if (fcntl(fd, F_SETFL, O_NONBLOCK) < 0) { close(fd); return; }
        uint32_t phone = from.sin_addr.s_addr;
        int same = 0;
        for (int i = 0; i < LR_PLACES; i++) same += s->places[i].at != FREE && s->places[i].phone == phone;
        if (s->set.most_per_phone && same >= s->set.most_per_phone && !give_up_one(s, net, phone, false)) { close(fd); continue; }
        int one = 1;
        struct timeval second = { .tv_sec = 1 };
        setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &second, sizeof second);       /* so long may closing wait for memory */
        *place = (lr_place){ .fd = fd, .at = HEAD, .net = (uint8_t)net, .phone = phone, .since = s->now, .moved = s->now };
    }
}
static void watch_the_clock(lr_serve *s) {
    for (int i = 0; i < LR_PLACES; i++) {
        lr_place *c = &s->places[i];
        uint32_t here = age(s, c->since), still = age(s, c->moved);
        switch (c->at) {
        case HEAD: if (here >= (c->got ? HEAD_MOST : SILENT_MOST)) drop(s, c, false); break;
        case BODY: if (here >= BODY_MOST) body_done(s, c, false); break;
        case UPDATE: if (still >= IDLE_MOST || (c->refused && here >= REST_MOST)) update_done(s, c); break;
        case REST: if (still >= STUCK || here >= REST_MOST) { take_back(s, c); answer(s, c, &s->answer); } break;
        case CARD: if (here >= IDLE_MOST) drop(s, c, true); break;
        case SEND: if (still >= IDLE_MOST || here >= 60000 + c->total) drop(s, c, true); break;      /* after a minute, at least 1 KB each second */
        case BYE: if (here >= IDLE_MOST) drop(s, c, true); break;
        default: break;
        }
    }
    if (count(s, -1, LINE, LINE) && !s->set.roomy()) give_up_one(s, -1, 0, true);
}

/* ---- Opening and closing ---- */
void lr_serve_open(lr_serve *s, const lr_serve_setup *setup) {
    memset(s, 0, sizeof *s);
    s->set = *setup;
    for (int i = 0; i < LR_PLACES; i++) s->places[i].fd = -1;
    for (int n = 0; n < 2; n++) { s->listener[n] = -1; atomic_store(&s->offered[n], -1); }
}
void lr_serve_listen(lr_serve *s, lr_net net, int fd) { atomic_store(&s->open[net], true); atomic_store(&s->offered[net], fd); }
void lr_serve_stop(lr_serve *s, lr_net net) { atomic_store(&s->stopping[net], true); }
bool lr_serve_is_open(const lr_serve *s, lr_net net) { return atomic_load(&s->open[net]); }
static void orders(lr_serve *s) {
    for (int n = 0; n < 2; n++) {
        int fd = atomic_exchange(&s->offered[n], -1);
        if (fd >= 0) { s->listener[n] = fd; s->full[n] = false; }
        if (!atomic_load(&s->stopping[n])) continue;
        if (!s->stop_seen[n]) { s->stop_seen[n] = true; s->stop_at[n] = s->now; }
        if (s->listener[n] >= 0) { close(s->listener[n]); s->listener[n] = -1; }
        bool over = age(s, s->stop_at[n]) >= STOP_MOST;
        for (int i = 0; i < LR_PLACES; i++) {
            lr_place *c = &s->places[i];
            if (c->at != FREE && c->net == n && (over || c->at == HEAD || c->at == LINE || (c->at == BYE && age(s, c->since) >= PATIENCE))) drop(s, c, over);
        }
        if (count(s, n, HEAD, BYE)) continue;
        s->stop_seen[n] = false;
        atomic_store(&s->stopping[n], false);
        atomic_store(&s->open[n], false);
    }
}
void lr_serve_round(lr_serve *s, uint32_t wait) {
    fd_set in, out;
    int top = -1;
    clock_now(s);
    orders(s);
    next_in_line(s);
    FD_ZERO(&in); FD_ZERO(&out);
#define WATCH(which, set) do { int fd_ = (which); FD_SET(fd_, set); if (fd_ > top) top = fd_; } while (0)
#define AT_MOST(limit) do { if (wait > (limit)) wait = (limit); } while (0)
    for (int n = 0; n < 2; n++) {
        if (s->full[n] && age(s, s->full_at[n]) >= PAUSE) s->full[n] = false;
        if (s->listener[n] < 0) continue;
        if (s->full[n]) AT_MOST(PAUSE); else WATCH(s->listener[n], &in);
    }
    for (int i = 0; i < LR_PLACES; i++) {
        lr_place *c = &s->places[i];
        if (c->starved && age(s, c->starved_at) >= PAUSE) c->starved = false;
        if (c->at == LINE) AT_MOST(PAUSE);
        else if (c->at == CARD) AT_MOST(3);
        else if (c->at == SEND) { if (c->starved) AT_MOST(PAUSE); else if (c->left) WATCH(c->fd, &out); else AT_MOST(3); }
        else if (c->at != FREE) WATCH(c->fd, &in);
    }
    struct timeval limit = { .tv_sec = wait / 1000, .tv_usec = (wait % 1000) * 1000 };
    int ready = WAIT_FOR(top + 1, &in, &out, NULL, &limit);
    if (ready < 0) { limit = (struct timeval){ .tv_usec = PAUSE * 1000 }; WAIT_FOR(0, NULL, NULL, NULL, &limit); }
    clock_now(s);
#define IS_READY(fd, set) (ready < 0 || (ready > 0 && FD_ISSET(fd, set)))    /* after an error everybody gets a try: nothing here waits */
    for (int k = 0; k < LR_PLACES; k++) {
        lr_place *c = &s->places[(s->turn + k) % LR_PLACES];
        switch (c->at) {
        case HEAD: if (IS_READY(c->fd, &in)) read_head(s, c); break;
        case BODY: case UPDATE: case REST: if (IS_READY(c->fd, &in)) read_on(s, c); break;
        case CARD: card_done(s, c); break;
        case SEND: if (!c->starved && (!c->left || IS_READY(c->fd, &out))) send_on(s, c); break;
        case BYE: if (IS_READY(c->fd, &in)) read_bye(s, c); break;
        default: break;
        }
    }
    s->turn = (s->turn + 1) % LR_PLACES;
    for (int n = 0; n < 2; n++) if (s->listener[n] >= 0 && !s->full[n] && IS_READY(s->listener[n], &in)) let_in(s, n);
    watch_the_clock(s);
}
