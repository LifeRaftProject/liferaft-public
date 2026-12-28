/* Focused portable test of moderator deletion ordering, using only synthetic
   record heads and an in-memory per-record save failure. No device access. */
#include "lr_messages.h"
#include <stdio.h>
#include <string.h>

typedef struct {
    bool present[LR_MESSAGES];
    int fail;
    unsigned attempts[LR_MESSAGES];
} fixture;

static bool save(void *ctx, const char *key, const void *data, size_t len) {
    fixture *f = ctx;
    unsigned at;
    char trailing;
    if (data || len || sscanf(key, "msg%u%c", &at, &trailing) != 1 || at >= LR_MESSAGES) return false;
    f->attempts[at]++;
    if ((int)at == f->fail) return false;
    f->present[at] = false;
    return true;
}
#define CHECK(condition, message) do { if (!(condition)) { fprintf(stderr, "%s\n", message); return 1; } } while (0)
static void setup(lr_messages *m, lr_platform *p, fixture *f) {
    memset(m, 0, sizeof *m);
    memset(f, 0, sizeof *f);
    *p = (lr_platform){ .ctx = f, .save = save };
    m->p = p;
    m->rules = (lr_message_rules){ .mode = LR_BOARD_OPEN, .hours = 48, .letters = 280 };
    m->heads[0] = (lr_message_head){ .seq = 10, .posted = 100, .state = LR_MSG_HIDDEN };
    m->heads[1] = (lr_message_head){ .seq = 11, .posted = 101, .parent = 10, .state = LR_MSG_VISIBLE };
    m->heads[2] = (lr_message_head){ .seq = 12, .posted = 102, .state = LR_MSG_VISIBLE };
    f->present[0] = f->present[1] = f->present[2] = true;
    f->fail = 1;
}

static int clear_test(void) {
    lr_messages m; lr_platform p; fixture f;
    setup(&m, &p, &f);
    CHECK(!lr_messages_shown(&m, 1, 103, false), "reply starts hidden");
    CHECK(!lr_messages_clear(&m), "partial clear must fail");
    CHECK(f.present[0] && f.present[1], "failed clear must retain hidden parent and reply");
    CHECK(!f.present[2], "unrelated message can be removed");
    CHECK(!lr_messages_shown(&m, 1, 103, false), "reply stays hidden after clear failure");
    CHECK(lr_messages_shown(&m, 1, 103, true), "owner still sees remaining reply");
    CHECK(f.attempts[1] == 1 && f.attempts[0] == 0, "no automatic retry or parent removal");
    f.fail = -1;
    CHECK(lr_messages_clear(&m), "clear succeeds on explicit retry");
    CHECK(!f.present[0] && !f.present[1] && !m.heads[0].seq && !m.heads[1].seq, "retry clears thread");

    setup(&m, &p, &f);
    m.heads[2].parent = 11; /* tolerate legacy nested records */
    f.fail = 2;
    CHECK(!lr_messages_clear(&m) && f.present[0] && f.present[1] && f.present[2], "nested chain stays attached on failure");
    f.fail = -1;
    CHECK(lr_messages_clear(&m), "nested chain can be cleared on retry");

    setup(&m, &p, &f);
    m.heads[0].parent = 11;
    f.fail = -1;
    CHECK(!lr_messages_clear(&m) && f.present[0] && f.present[1], "damaged cycle is retained, not looped or split");
    puts("Moderator clear preserves surviving thread relationships");
    return 0;
}
static int remove_test(void) {
    lr_messages m; lr_platform p; fixture f;
    setup(&m, &p, &f);
    CHECK(!lr_messages_remove(&m, 0), "interrupted parent removal must fail");
    CHECK(f.present[0] && f.present[1], "failed remove must retain hidden parent and reply");
    CHECK(!lr_messages_shown(&m, 1, 103, false), "reply stays hidden after remove failure");
    CHECK(f.present[2], "unrelated message preserved");
    f.fail = -1;
    CHECK(lr_messages_remove(&m, 0) && !f.present[0] && !f.present[1] && f.present[2], "retry removes only thread");
    puts("Moderator parent removal preserves surviving reply moderation");
    return 0;
}
int main(int argc, char **argv) {
    if (argc != 2) return 2;
    if (!strcmp(argv[1], "clear")) return clear_test();
    if (!strcmp(argv[1], "remove")) return remove_test();
    return 2;
}
