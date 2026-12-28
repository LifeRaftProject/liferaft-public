#include "lr_app.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "lr_json.h"

#define STORE(a) (&(a)->store)
#define GUEST_BODY_MOST 4096   /* a guest sends at most a short message */
#define INDEX_MOST (256 * 1024)   /* a package list that the owner's page reads */
#define CONFIG(a) (&(a)->store.config)
enum { GUEST = LR_GUEST, SETUP = LR_SETUP, ADMIN = LR_ADMIN };
static const char *const LEVELS[] = { "info", "urgent", "important", NULL };
static const char PACKAGE_CSP[] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self'";

/* ---- Answers ---- */
static uint32_t up(const lr_app *a) { return a->p->uptime(a->p->ctx); }
uint32_t lr_app_time(const lr_app *a) { return a->time_quality ? (uint32_t)(a->time_base + up(a)) : 0; }
static const char *time_quality(const lr_app *a) { return a->time_quality == 2 ? "set" : a->time_quality ? "estimated" : "unknown"; }
static void set_time(lr_app *a, uint32_t t) { if (!t) return; a->time_base = (int64_t)t - up(a); a->time_quality = 2; if (a->p->set_time) a->p->set_time(a->p->ctx, t); }

void lr_answer_free(lr_answer *out) { lr_buf_free(&out->body); lr_wipe(out->cookie, sizeof out->cookie); }
static lr_buf *begin_json(lr_answer *out, int status) {
    lr_buf_free(&out->body);
    lr_buf_init(&out->body, 160 * 1024);
    out->status = status; out->type = "application/json"; out->cache = "no-store";
    return &out->body;
}
static void refuse_after(lr_answer *out, int status, const char *error, const char *field, uint32_t retry) {
    lr_buf *b = begin_json(out, status);
    lr_put(b, "{\"schema\":\"liferaft.error/1\",\"error\":"); lr_put_text(b, error);
    lr_put(b, ",\"field\":"); lr_put_text_or_null(b, field);
    if (retry) lr_putf(b, ",\"retry_after\":%lu}", (unsigned long)retry); else lr_put(b, ",\"retry_after\":null}");
    out->after = LR_AFTER_NOTHING;
    out->cookie[0] = 0;
    if (retry) snprintf(out->allow_retry, sizeof out->allow_retry, "%lu", (unsigned long)retry);
}
static void refuse(lr_answer *out, int status, const char *error) { refuse_after(out, status, error, NULL, 0); }
static void bad_value(lr_answer *out, const char *field) { refuse_after(out, 400, "bad_value", field, 0); }
static void not_stored(lr_answer *out) { refuse(out, 503, "not_stored"); }
void lr_app_too_busy(lr_answer *out, uint32_t retry) { memset(out, 0, sizeof *out); refuse_after(out, 429, "busy", NULL, retry); }
void lr_app_unreadable(lr_answer *out, bool too_long) { memset(out, 0, sizeof *out); refuse(out, too_long ? 431 : 400, too_long ? "too_large" : "bad_request"); }
static bool refused_try(lr_answer *out, lr_auth_result r, uint32_t wait, const char *wrong) {
    if (r == LR_AUTH_OK) return false;
    if (r == LR_AUTH_WAIT) refuse_after(out, 429, "too_many_tries", NULL, wait);
    else if (r == LR_AUTH_WRONG) refuse_after(out, 401, wrong, NULL, wait);
    else not_stored(out);
    return true;
}
/* Shows what is stored, never what was wished. If the answer didn't fit, it says so instead of sending half of it. */
static void finish(lr_answer *out) { if (out->body.failed) refuse(out, 500, "internal"); }

/* ---- Parts of answers ---- */
static void put_field(lr_buf *b, const char *name, const char *text) { lr_putf(b, "\"%s\":", name); lr_put_text(b, text); }
static void put_time(const lr_app *a, lr_buf *b) { lr_put(b, "{\"unix\":"); lr_put_time(b, lr_app_time(a)); lr_putf(b, ",\"quality\":\"%s\"}", time_quality(a)); }
static void put_region(lr_buf *b, const lr_region *r) { lr_put(b, "{\"country\":"); lr_put_text_or_null(b, r->country); lr_put(b, ",\"emergency_number\":"); lr_put_text_or_null(b, r->number); lr_put(b, "}"); }
static void put_hotspot(lr_buf *b, const lr_hotspot *h, bool with_password) {
    lr_put(b, "{"); put_field(b, "ssid", h->ssid); lr_putf(b, ",\"access\":\"%s\"", LR_ACCESS[h->open]);
    if (with_password) { lr_put(b, ","); put_field(b, "password", h->password); }
    lr_putf(b, ",\"session_minutes\":%u,\"max_guests\":%u,\"channel\":%u}", h->session_minutes, h->max_guests, h->channel);
}
static void put_power(lr_buf *b, const lr_config *c) {
    const lr_power_plan *w = &c->power;
    const lr_hours *h = &c->hours;
    lr_putf(b, "{\"mode\":\"%s\",\"conservation_on_minutes\":%u,\"conservation_period_minutes\":%u,\"standby_checkin_minutes\":%u,\"storage_checkin_hours\":%u,\"schedule_start_minute\":%u,\"schedule_minutes\":%u",
        LR_MODES[w->mode], w->on_minutes, w->period_minutes, w->standby_minutes, w->storage_hours, h->start, h->minutes);
    if (h->maintenance != LR_NEVER) lr_putf(b, ",\"maintenance_start_minute\":%u", h->maintenance);
    lr_put(b, "}");
}
static const char *card_word(const lr_app *a) { return a->card == LR_CARD_OK ? "ok" : a->card == LR_CARD_NONE ? "none" : "error"; }
static void put_capabilities(const lr_app *a, lr_buf *b) {
    lr_putf(b, "{\"card\":\"%s\",\"battery_reading\":\"no\",\"display\":\"no\",\"status_light\":\"no\",\"radio\":\"no\",\"enrollment\":\"no\",\"synchronization\":\"no\",\"guest_isolation\":\"unverified\"}", a->p->card_slot ? "yes" : "no");
}
static void put_number(lr_buf *b, bool known, uint64_t v) { if (known) lr_putf(b, "%llu", (unsigned long long)v); else lr_put(b, "null"); }
static void put_status(const lr_app *a, lr_buf *b) {
    uint64_t total = 0, left = 0;
    uint32_t available = 0, lowest = 0, outside = 0;
    bool space = a->card == LR_CARD_OK && a->p->card_space(a->p->ctx, &total, &left);
    a->p->memory(a->p->ctx, &available, &lowest, &outside);
    lr_putf(b, "{\"uptime_seconds\":%lu,\"start_reason\":\"%s\",\"time\":", (unsigned long)up(a), a->p->start_reason);
    put_time(a, b);
    lr_put(b, ",\"power\":{\"battery_percent\":{\"quality\":\"UNAVAILABLE\",\"value\":null},\"battery_volts\":{\"quality\":\"UNAVAILABLE\",\"value\":null},\"external\":\"unknown\"}");
    lr_putf(b, ",\"storage\":{\"state\":\"%s\",\"total_bytes\":", card_word(a)); put_number(b, space, total);
    lr_put(b, ",\"free_bytes\":"); put_number(b, space, left);
    lr_put(b, "},\"memory\":{\"free_bytes\":"); put_number(b, available, available);
    lr_put(b, ",\"lowest_free_bytes\":"); put_number(b, lowest, lowest);
    lr_put(b, ",\"psram_free_bytes\":"); put_number(b, outside, outside);
    lr_put(b, "}}");
}
/* Guests learn only of packages that they can open anyway. */
static bool package_open(const lr_app *a, const char *id) {
    if (CONFIG(a)->power.mode == LR_MODE_CRITICAL) return false;
    for (int i = 0; i < a->packages.count; i++) if (!strcmp(a->packages.list[i].id, id)) return lr_packages_state(&a->packages, &a->packages.list[i]) == LR_PKG_PUBLIC;
    return false;
}
static void put_home(lr_buf *b, const lr_app *a, bool guest) {
    const lr_home *h = &STORE(a)->home;
    lr_putf(b, "{\"theme\":\"%s\"", LR_THEMES[h->theme]);
    if (h->name[0]) { lr_put(b, ",\"name\":"); lr_put_text(b, h->name); }
    if (h->welcome[0]) { lr_put(b, ",\"welcome\":"); lr_put(b, h->welcome); }
    lr_put(b, ",\"hidden\":[");
    bool first = true;
    for (int i = 0; i < LR_TOPIC_COUNT; i++) if (h->hidden & (1u << i)) { lr_putf(b, "%s\"%s\"", first ? "" : ",", LR_TOPICS[i]); first = false; }
    lr_put(b, "],\"featured\":[");
    first = true;
    for (int i = 0; i < h->featured_count; i++) {
        if (guest && !strncmp(h->featured[i], "package:", 8) && !package_open(a, h->featured[i] + 8)) continue;
        if (!first) lr_put(b, ",");
        first = false;
        lr_put_text(b, h->featured[i]);
    }
    lr_put(b, "]}");
}
static void answer_catalog(lr_app *a, lr_answer *out) {
    const lr_config *c = CONFIG(a);
    lr_buf *b = begin_json(out, 200);
    uint32_t t0 = lr_app_time(a);
    lr_putf(b, "{\"schema\":\"liferaft.public-catalog/1\",\"product\":\"" LR_PRODUCT "\",\"firmware\":\"%s\",\"boot\":\"%s\",\"time\":", a->p->version, a->boot);
    put_time(a, b);
    lr_put(b, ",\"region\":"); put_region(b, &c->region);
    lr_putf(b, ",\"hotspot\":{\"password_required\":%s,\"session_minutes\":%u,\"schedule\":", c->hotspot.open ? "false" : "true", c->hotspot.session_minutes);
    if (c->power.mode == LR_MODE_CONSERVATION) lr_putf(b, "{\"on_minutes\":%u,\"period_minutes\":%u}", c->power.on_minutes, c->power.period_minutes); else lr_put(b, "null");
    if (c->power.mode == LR_MODE_SCHEDULED && t0) lr_putf(b, ",\"hours\":{\"start_minute\":%u,\"minutes\":%u}", c->hours.start, c->hours.minutes);
    lr_putf(b, "},\"content\":{\"core_version\":\"%s\",\"core_verified\":\"%s\",\"storage\":\"%s\"},\"announcements\":[", LR_CONTENT_VERSION, LR_CONTENT_DATE, card_word(a));
    uint32_t t = t0;
    bool first = true;
    for (int i = 0; i < STORE(a)->notice_count; i++) {
        const lr_notice *n = &STORE(a)->notices[i];
        if (n->expires && t && n->expires <= t) continue;
        if (n->starts && (!t || n->starts > t)) continue;      /* hidden until the time is known and reached */
        if (!first) lr_put(b, ",");
        first = false;
        lr_put(b, n->json);
    }
    lr_putf(b, "],\"board\":{\"mode\":\"%s\"},\"safety\":{\"on\":%s},\"home\":", LR_BOARD_MODES[a->board.rules.mode], a->safety.on ? "true" : "false");
    put_home(b, a, true);
    lr_put(b, ",\"packages\":[");
    first = true;
    for (int i = 0; i < a->packages.count; i++) {
        const lr_package *k = &a->packages.list[i];
        if (c->power.mode == LR_MODE_CRITICAL || lr_packages_state(&a->packages, k) != LR_PKG_PUBLIC) continue;
        lr_putf(b, "%s{\"id\":\"%s\",\"version\":\"%s\",\"title\":", first ? "" : ",", k->id, k->version);
        first = false;
        lr_put(b, k->title);
        lr_put(b, ",\"index\":"); lr_put_text(b, k->index);
        char sha[65]; lr_hex(sha, k->manifest_sha, 32);
        lr_putf(b, ",\"signed\":%s,\"manifest_sha256\":\"%s\"}", k->signature == LR_SIGNED_VALID ? "true" : "false", sha);
    }
    lr_put(b, "]}");
}
/* An upload of a package: waiting for more, being read back, or found damaged. */
static void put_incoming(const lr_incoming *in, lr_buf *b) {
    if (in->state == LR_IN_NONE) { lr_put(b, "null"); return; }
    lr_putf(b, "{\"state\":\"%s\",\"id\":\"%s\",\"version\":\"%s\",\"title\":", LR_INCOMING_STATES[in->state], in->one.id, in->one.version);
    lr_put(b, in->one.title);
    lr_putf(b, ",\"received\":%llu,\"total\":%llu,", (unsigned long long)in->received, (unsigned long long)in->total);
    lr_putf(b, "\"files\":%d,\"checked_files\":%d}", in->one.file_count, in->checked);
}
static void answer_state(lr_app *a, lr_answer *out) {
    static const char *const updates[] = { "none", "receiving", "ready", "trial" };
    const lr_config *c = CONFIG(a);
    lr_buf *b = begin_json(out, 200);
    lr_putf(b, "{\"schema\":\"liferaft.admin-state/1\",\"device\":{\"device_id\":\"%s\",\"product\":\"" LR_PRODUCT "\",\"label\":\"%s\",\"board\":\"%s\",\"firmware\":\"%s\",\"capabilities\":", c->device_id, c->label, a->p->board, a->p->version);
    put_capabilities(a, b);
    lr_put(b, "},\"status\":"); put_status(a, b);
    uint32_t end = a->owner_last + LR_IDLE_SECONDS, t = up(a);
    lr_put(b, ",\"owner_network\":{"); put_field(b, "ssid", c->owner_ssid); lr_putf(b, ",\"closes_in_seconds\":%lu},\"hotspot\":", (unsigned long)(end > t ? end - t : 0));
    put_hotspot(b, &c->hotspot, false);
    lr_put(b, ",\"region\":"); put_region(b, &c->region);
    lr_put(b, ",\"power\":"); put_power(b, c);
    lr_putf(b, ",\"content\":{\"core_version\":\"%s\",\"core_verified\":\"%s\",\"packages\":[", LR_CONTENT_VERSION, LR_CONTENT_DATE);
    for (int i = 0; i < a->packages.count; i++) {
        const lr_package *k = &a->packages.list[i];
        char sha[65];
        lr_hex(sha, k->manifest_sha, 32);
        lr_putf(b, "%s{\"id\":\"%s\",\"version\":\"%s\",\"title\":", i ? "," : "", k->id, k->version);
        lr_put(b, k->title);
        lr_put(b, ",\"publisher\":"); lr_put_text(b, k->publisher); lr_putf(b, ",\"created\":\"%s\"", k->created);
        lr_putf(b, ",\"state\":\"%s\",\"signature\":\"%s\",\"manifest_sha256\":\"%s\"", LR_PACKAGE_STATES[lr_packages_state(&a->packages, k)], LR_SIGNATURES[k->signature], sha);
        lr_putf(b, ",\"files\":%d,\"size_bytes\":%llu,\"checked_files\":%d}", k->file_count, (unsigned long long)k->bytes, k->checked);
    }
    lr_putf(b, "],\"unreadable\":%d,\"incoming\":", a->packages.unreadable);
    put_incoming(&a->incoming, b);
    lr_put(b, "},\"announcements\":[");
    for (int i = 0; i < STORE(a)->notice_count; i++) { if (i) lr_put(b, ","); lr_put(b, STORE(a)->notices[i].json); }
    const lr_message_rules *m = &a->board.rules;
    lr_putf(b, "],\"board\":{\"mode\":\"%s\",\"approve\":%s,\"hours\":%u,\"letters\":%u,\"waiting\":%d,\"reported\":%d}", LR_BOARD_MODES[m->mode], m->approve ? "true" : "false", m->hours, m->letters,
        lr_messages_count(&a->board, LR_MSG_WAITING), lr_messages_reported(&a->board));
    lr_putf(b, ",\"safety\":{\"on\":%s,\"ok\":%d,\"help\":%d}", a->safety.on ? "true" : "false", lr_safety_count(&a->safety, LR_SAFE, lr_app_time(a)), lr_safety_count(&a->safety, LR_NEEDS_HELP, lr_app_time(a)));
    lr_put(b, ",\"home\":"); put_home(b, a, false);
    lr_putf(b, ",\"update\":{\"state\":\"%s\",\"version\":", updates[a->update.state]); lr_put_text_or_null(b, a->update.version);
    lr_put(b, "},\"selftest\":");
    if (a->selftest.done) { lr_putf(b, "{\"passed\":%s,\"at\":", a->selftest.passed ? "true" : "false"); lr_put_time(b, a->selftest.at); lr_put(b, "}}"); } else lr_put(b, "null}");
}
static void answer_session(lr_app *a, lr_answer *out, const lr_session *s, const char *id, const char *code) {
    (void)a;
    lr_buf *b = begin_json(out, 200);
    if (s) lr_putf(b, "{\"schema\":\"liferaft.session/1\",\"signed_in\":true,\"token\":\"%s\",\"idle_seconds\":%d", s->token, LR_IDLE_SECONDS);
    else lr_put(b, "{\"schema\":\"liferaft.session/1\",\"signed_in\":false,\"token\":null,\"idle_seconds\":0");
    if (code) lr_putf(b, ",\"recovery_code\":\"%s\"", code);
    lr_put(b, "}");
    if (id) snprintf(out->cookie, sizeof out->cookie, "lr_owner=%s; Path=/api/v1/admin; HttpOnly; SameSite=Strict%s", id, *id ? "" : "; Max-Age=0");
}
static void answer_accepted(lr_answer *out, const char *action, lr_after after, const lr_config *next) {
    lr_buf *b = begin_json(out, 200);
    lr_putf(b, "{\"schema\":\"liferaft.accepted/1\",\"action\":\"%s\",\"in_seconds\":2,\"next_owner_network\":", action);
    if (next) { lr_put(b, "{"); put_field(b, "ssid", next->owner_ssid); lr_put(b, ","); put_field(b, "password", next->owner_password); lr_put(b, "}}"); } else lr_put(b, "null}");
    out->after = after;
}
static void event(lr_app *a, lr_event e) { lr_store_event(STORE(a), e, lr_app_time(a)); }

/* ---- Reading requests ---- */
typedef struct { lr_json j; lr_token *tokens; } parsed;
static bool all_digits(const char *s) { return s[strspn(s, "0123456789")] == 0; }
static bool read_region(lr_reader *r, lr_region *out) {
    memset(out, 0, sizeof *out);
    if (lr_read_nullable(r, "country", out->country, sizeof out->country) && out->country[0] && (strlen(out->country) != 2 || strspn(out->country, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") != 2)) lr_read_bad(r, "country");
    if (lr_read_nullable(r, "emergency_number", out->number, sizeof out->number) && out->number[0] && (strlen(out->number) < 2 || !all_digits(out->number))) lr_read_bad(r, "emergency_number");
    return lr_read_end(r);
}
static bool plain_name(const char *s) { for (; *s; s++) if ((unsigned char)*s < 0x20 || *s == 0x7f) return false; return true; }
/* out holds the stored settings at first. A password that isn't sent stays as it is, unless need_password says there is none yet. */
static bool read_hotspot(lr_reader *r, lr_hotspot *out, bool has_channel, bool need_password) {
    char ssid[33], password[64];
    int64_t n;
    if (!lr_read_text(r, "ssid", ssid, sizeof ssid, 1, 32) || !plain_name(ssid)) lr_read_bad(r, "ssid"); else lr_copy(out->ssid, sizeof out->ssid, ssid);
    int access = lr_read_choice(r, "access", LR_ACCESS);
    if (lr_read_has(r, "password")) {
        bool ok = lr_read_text(r, "password", password, sizeof password, 8, 63);
        for (const char *s = password; ok && *s; s++) ok = *s >= ' ' && *s <= '~';
        if (ok) lr_copy(out->password, sizeof out->password, password); else lr_read_bad(r, "password");
        lr_wipe(password, sizeof password);
    } else if (access == 0 && need_password) lr_read_bad(r, "password");
    if (access >= 0) out->open = (uint8_t)access;
    if (lr_read_int(r, "session_minutes", 0, 1440, &n)) out->session_minutes = (uint16_t)n;
    if (lr_read_int(r, "max_guests", 1, 10, &n)) out->max_guests = (uint8_t)n;
    if (has_channel && lr_read_int(r, "channel", 1, 11, &n)) { if (n == 1 || n == 6 || n == 11) out->channel = (uint8_t)n; else lr_read_bad(r, "channel"); }
    return lr_read_end(r);
}
static bool read_power(lr_reader *r, lr_config *wish) {
    lr_power_plan *out = &wish->power;
    lr_hours h = wish->hours;
    int64_t start = h.start, length = h.minutes, maintenance = LR_NEVER;
    int64_t on = 0, period = 0, standby = 0, hours = 0;
    int mode = lr_read_choice(r, "mode", LR_MODES);
    lr_read_int(r, "conservation_on_minutes", 5, 720, &on);
    lr_read_int(r, "conservation_period_minutes", 10, 1440, &period);
    lr_read_int(r, "standby_checkin_minutes", 5, 1440, &standby);
    lr_read_int(r, "storage_checkin_hours", 1, 168, &hours);
    /* A page or a backup from an older version doesn't have these. */
    if (mode == LR_MODE_SCHEDULED || lr_read_has(r, "schedule_start_minute")) lr_read_int(r, "schedule_start_minute", 0, 1439, &start);
    if (mode == LR_MODE_SCHEDULED || lr_read_has(r, "schedule_minutes")) lr_read_int(r, "schedule_minutes", 5, 1440, &length);
    if (lr_read_has(r, "maintenance_start_minute")) lr_read_int(r, "maintenance_start_minute", 0, 1439, &maintenance);
    if (!r->bad && on >= period) lr_read_bad(r, "conservation_on_minutes");
    if (!lr_read_end(r)) return false;
    *out = (lr_power_plan){ .mode = (uint8_t)mode, .storage_hours = (uint8_t)hours, .on_minutes = (uint16_t)on, .period_minutes = (uint16_t)period, .standby_minutes = (uint16_t)standby };
    h.start = (uint16_t)start; h.minutes = (uint16_t)length; h.maintenance = (uint16_t)maintenance;
    wish->hours = h;
    return true;
}
static bool read_board_rules(lr_reader *r, lr_message_rules *out) {
    int mode = lr_read_choice(r, "mode", LR_BOARD_MODES);
    bool approve;
    lr_read_bool(r, "approve", &approve);
    int64_t hours = 0, letters = 0;
    lr_read_int(r, "hours", 1, 720, &hours);
    lr_read_int(r, "letters", 80, LR_MESSAGE_TEXT, &letters);
    if (!lr_read_end(r)) return false;
    *out = (lr_message_rules){ .mode = (uint8_t)mode, .approve = approve, .hours = (uint16_t)hours, .letters = (uint16_t)letters };
    return true;
}
/* Makes the stored form of a notice. id and posted come from the Mini, except when a backup brings them back. */
static bool read_notice(lr_reader *r, lr_notice *out, bool from_backup) {
    lr_buf b;
    lr_buf_init(&b, LR_NOTICE_BYTES);
    int level = lr_read_choice(r, "level", LEVELS), category = -1;
    bool pinned = false;
    if (from_backup) {
        if (!lr_read_text(r, "id", out->id, sizeof out->id, 10, 10) || strncmp(out->id, "n-", 2) || strspn(out->id + 2, "0123456789abcdef") != 8) lr_read_bad(r, "id");
        lr_read_time(r, "posted", &out->posted);
    }
    lr_read_time(r, "expires", &out->expires);
    if (lr_read_has(r, "starts")) lr_read_time(r, "starts", &out->starts);
    if (lr_read_has(r, "pinned")) lr_read_bool(r, "pinned", &pinned);
    if (lr_read_has(r, "category")) category = lr_read_choice(r, "category", LR_CATEGORIES);
    out->level = (uint8_t)(level < 0 ? 0 : level);
    lr_putf(&b, "{\"id\":\"%s\",\"level\":\"%s\",\"title\":", out->id, LEVELS[out->level]);
    if (!lr_json_languages(r->j, lr_read_part(r, "title", LR_J_OBJECT), 80, &b)) lr_read_bad(r, "title");
    lr_put(&b, ",\"message\":");
    if (!lr_json_languages(r->j, lr_read_part(r, "message", LR_J_OBJECT), 500, &b)) lr_read_bad(r, "message");
    if (lr_read_has(r, "source")) { lr_put(&b, ",\"source\":"); if (!lr_json_languages(r->j, lr_read_part(r, "source", LR_J_OBJECT), 80, &b)) lr_read_bad(r, "source"); }
    lr_put(&b, ",\"posted\":"); lr_put_time(&b, out->posted);
    if (out->starts) { lr_put(&b, ",\"starts\":"); lr_put_time(&b, out->starts); }
    lr_put(&b, ",\"expires\":"); lr_put_time(&b, out->expires);
    if (pinned) lr_put(&b, ",\"pinned\":true");
    if (category >= 0) lr_putf(&b, ",\"category\":\"%s\"", LR_CATEGORIES[category]);
    lr_put(&b, "}");
    if (!lr_read_end(r) || b.failed) { lr_read_bad(r, "message"); lr_buf_free(&b); return false; }
    out->json = b.data;
    return true;
}
static bool read_passphrase(lr_reader *r, const char *name, char out[516], bool new_one) {
    if (!lr_read_text(r, name, out, 516, 1, 128)) return false;
    if (new_one && !lr_passphrase_ok(out)) { lr_read_bad(r, name); return false; }
    return true;
}

/* A featured entry names a built-in guide or a package on the card. */
static bool ref_ok(const char *s) {
    bool guide = !strncmp(s, "guide:", 6);
    if (!guide && strncmp(s, "package:", 8)) return false;
    const char *id = s + (guide ? 6 : 8);
    size_t n = strlen(id);
    if (!n || n > (guide ? 64 : 40) || id[0] == '-' || id[0] == '.' || id[0] == '_') return false;
    return strspn(id, guide ? "abcdefghijklmnopqrstuvwxyz0123456789-._" : "abcdefghijklmnopqrstuvwxyz0123456789-") == n;
}
static bool read_home(lr_reader *r, lr_home *out) {
    memset(out, 0, sizeof *out);
    int theme = lr_read_choice(r, "theme", LR_THEMES);
    out->theme = (uint8_t)(theme < 0 ? 0 : theme);
    if (lr_read_has(r, "name") && (!lr_read_text(r, "name", out->name, sizeof out->name, 1, LR_HOME_NAME) || !plain_name(out->name))) lr_read_bad(r, "name");
    if (lr_read_has(r, "welcome")) {
        lr_buf b;
        lr_buf_init(&b, LR_WELCOME_BYTES);
        if (!lr_json_languages(r->j, lr_read_part(r, "welcome", LR_J_OBJECT), LR_WELCOME, &b) || b.failed) lr_read_bad(r, "welcome");
        else lr_copy(out->welcome, sizeof out->welcome, b.data);
        lr_buf_free(&b);
    }
    int hidden = lr_read_part(r, "hidden", LR_J_ARRAY);
    if (hidden >= 0) for (uint32_t t = (uint32_t)hidden + 1; t < r->j->tokens[hidden].next; t = r->j->tokens[t].next) {
        char topic[16];
        int which = -1;
        if (lr_json_string(r->j, (int)t, topic, sizeof topic) >= 0) for (int i = 0; LR_TOPICS[i]; i++) if (!strcmp(topic, LR_TOPICS[i])) which = i;
        if (which < 0 || out->hidden & (1u << which)) { lr_read_bad(r, "hidden"); break; }
        out->hidden |= (uint16_t)(1u << which);
    }
    int featured = lr_read_part(r, "featured", LR_J_ARRAY);
    if (featured >= 0 && r->j->tokens[featured].count > LR_FEATURED) lr_read_bad(r, "featured");
    else if (featured >= 0) for (uint32_t t = (uint32_t)featured + 1; t < r->j->tokens[featured].next; t = r->j->tokens[t].next) {
        char *ref = out->featured[out->featured_count];
        bool ok = lr_json_string(r->j, (int)t, ref, LR_REF_BYTES + 1) >= 0 && ref_ok(ref);
        for (int i = 0; ok && i < out->featured_count; i++) ok = strcmp(ref, out->featured[i]) != 0;
        if (!ok) { lr_read_bad(r, "featured"); break; }
        out->featured_count++;
    }
    return lr_read_end(r);
}

/* ---- What each address does ---- */
typedef struct { lr_app *a; lr_session *session; const lr_json *j; lr_answer *out; } job;
static bool end_reader(job *x, lr_reader *r) { if (lr_read_end(r)) return true; bad_value(x->out, r->field); return false; }
static bool may(job *x, const char *passphrase) { uint32_t wait = 0; lr_auth_result r = lr_auth_passphrase(&x->a->auth, passphrase, &wait); return !refused_try(x->out, r, wait, "wrong_passphrase"); }
static bool store_config(job *x, const lr_config *c, lr_event e) {
    if (!lr_store_config(STORE(x->a), c)) { not_stored(x->out); return false; }
    event(x->a, e);
    return true;
}

static void do_catalog(job *x) { answer_catalog(x->a, x->out); }
static void do_setup_status(job *x) {
    const lr_config *c = CONFIG(x->a);
    lr_buf *b = begin_json(x->out, 200);
    lr_putf(b, "{\"schema\":\"liferaft.setup-status/1\",\"provisioned\":false,\"device\":{\"label\":\"%s\",\"firmware\":\"%s\",\"board\":\"%s\"},\"deployment\":\"%s\",\"suggested\":{", c->label, x->a->p->version, x->a->p->board, x->a->deployment);
    put_field(b, "ssid", c->hotspot.ssid); lr_put(b, ","); put_field(b, "password", c->hotspot.password);
    lr_putf(b, ",\"access\":\"%s\",\"session_minutes\":%u,\"max_guests\":%u,\"power_mode\":\"%s\"},\"storage\":\"%s\"}", LR_ACCESS[c->hotspot.open], c->hotspot.session_minutes, c->hotspot.max_guests, LR_MODES[c->power.mode], card_word(x->a));
}
static void do_setup_commit(job *x) {
    lr_app *a = x->a;
    lr_config wish = *CONFIG(a);
    char text[64], passphrase[516] = "", id[65], code[LR_CODE_LENGTH + 1] = "";
    uint32_t time;
    lr_reader r, h, g;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "schema", text, sizeof text, 1, 60) || strcmp(text, "liferaft.setup-request/1")) lr_read_bad(&r, "schema");
    read_passphrase(&r, "passphrase", passphrase, true);
    lr_read_begin(&h, x->j, lr_read_part(&r, "hotspot", LR_J_OBJECT), "hotspot/");
    lr_read_begin(&g, x->j, lr_read_part(&r, "region", LR_J_OBJECT), "region/");
    int mode = lr_read_choice(&r, "power_mode", LR_MODES);
    lr_read_time(&r, "client_time", &time);
    if (!end_reader(x, &r)) goto done;
    if (!read_hotspot(&h, &wish.hotspot, false, true)) { bad_value(x->out, h.field); goto done; }
    if (!read_region(&g, &wish.region)) { bad_value(x->out, g.field); goto done; }
    if (!strcmp(passphrase, wish.hotspot.password)) { bad_value(x->out, "passphrase"); goto done; }
    wish.power.mode = (uint8_t)mode;
    wish.provisioned = 1;
    lr_owner_key(a->p, wish.owner_password);
    lr_auth_new_code(a->p, &wish, code);
    if (!lr_auth_set_passphrase(a->p, &wish, passphrase)) { refuse(x->out, 500, "internal"); goto done; }
    set_time(a, time);
    if (!store_config(x, &wish, LR_EV_SETUP_DONE)) goto done;
    lr_session_end(&a->auth, NULL);
    lr_session *s = lr_session_new(&a->auth, id);
    a->owner_open = true; a->owner_last = up(a);
    answer_session(a, x->out, s, id, NULL);                    /* for the cookie; the text is replaced */
    lr_buf *b = begin_json(x->out, 200);
    lr_putf(b, "{\"schema\":\"liferaft.setup-result/1\",\"provisioned\":true,\"recovery_code\":\"%s\",\"owner_network\":{", code);
    put_field(b, "ssid", wish.owner_ssid); lr_put(b, ","); put_field(b, "password", wish.owner_password);
    lr_put(b, "},\"guest_network\":{"); put_field(b, "ssid", wish.hotspot.ssid); lr_putf(b, ",\"access\":\"%s\",\"password\":", LR_ACCESS[wish.hotspot.open]);
    lr_put_text_or_null(b, wish.hotspot.open ? "" : wish.hotspot.password);
    lr_putf(b, "},\"token\":\"%s\"}", s->token);
done:
    lr_wipe(&wish, sizeof wish); lr_wipe(passphrase, sizeof passphrase); lr_wipe(code, sizeof code); lr_wipe(id, sizeof id);
}
static void do_session(job *x) { answer_session(x->a, x->out, x->session, NULL, NULL); }
static void do_sign_in(job *x) {
    char passphrase[516], id[65];
    uint32_t time, wait;
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    read_passphrase(&r, "passphrase", passphrase, false);
    lr_read_time(&r, "client_time", &time);
    if (end_reader(x, &r)) {
        lr_auth_result result = lr_auth_passphrase(&x->a->auth, passphrase, &wait);
        if (result == LR_AUTH_WRONG) event(x->a, LR_EV_SIGN_IN_FAILED);
        if (!refused_try(x->out, result, wait, "wrong_passphrase")) { set_time(x->a, time); event(x->a, LR_EV_SIGNED_IN); answer_session(x->a, x->out, lr_session_new(&x->a->auth, id), id, NULL); }
    }
    lr_wipe(passphrase, sizeof passphrase); lr_wipe(id, sizeof id);
}
static void do_recover(job *x) {
    lr_app *a = x->a;
    char typed[164], passphrase[516] = "", id[65], code[LR_CODE_LENGTH + 1] = "";
    uint32_t time, wait;
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    lr_read_text(&r, "recovery_code", typed, sizeof typed, 24, 40);
    read_passphrase(&r, "passphrase", passphrase, true);
    lr_read_time(&r, "client_time", &time);
    if (end_reader(x, &r)) {
        lr_auth_result result = lr_auth_code(&a->auth, typed, &wait);
        if (result == LR_AUTH_WRONG) event(a, LR_EV_RECOVERY_FAILED);
        if (!refused_try(x->out, result, wait, "wrong_code")) {
            lr_config wish = *CONFIG(a);
            lr_auth_new_code(a->p, &wish, code);
            if (!lr_auth_set_passphrase(a->p, &wish, passphrase)) refuse(x->out, 500, "internal");
            else if (set_time(a, time), store_config(x, &wish, LR_EV_RECOVERED)) { lr_session_end(&a->auth, NULL); answer_session(a, x->out, lr_session_new(&a->auth, id), id, code); }
            lr_wipe(&wish, sizeof wish);
        }
    }
    lr_wipe(typed, sizeof typed); lr_wipe(passphrase, sizeof passphrase); lr_wipe(code, sizeof code); lr_wipe(id, sizeof id);
}
static void do_sign_out(job *x) { lr_wipe(x->session, sizeof *x->session); event(x->a, LR_EV_SIGNED_OUT); answer_session(x->a, x->out, NULL, "", NULL); }
static void do_state(job *x) { answer_state(x->a, x->out); }
static void do_guest_access(job *x) {
    const lr_hotspot *h = &CONFIG(x->a)->hotspot;
    lr_buf *b = begin_json(x->out, 200);
    lr_put(b, "{\"schema\":\"liferaft.guest-access/1\","); put_field(b, "ssid", h->ssid);
    lr_putf(b, ",\"access\":\"%s\",\"password\":", LR_ACCESS[h->open]); lr_put_text_or_null(b, h->open ? "" : h->password);
    lr_put(b, ",\"name_url\":\"" LR_HOME "\",\"number_url\":\"http://"); lr_put(b, x->a->p->address); lr_put(b, "/\"}");
}
static void do_hotspot(job *x) {
    lr_config wish = *CONFIG(x->a);
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!read_hotspot(&r, &wish.hotspot, true, false)) bad_value(x->out, r.field);
    else if (store_config(x, &wish, LR_EV_HOTSPOT_CHANGED)) answer_state(x->a, x->out);
    lr_wipe(&wish, sizeof wish);
}
static void do_region(job *x) {
    lr_config wish = *CONFIG(x->a);
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!read_region(&r, &wish.region)) bad_value(x->out, r.field);
    else if (store_config(x, &wish, LR_EV_HOTSPOT_CHANGED)) answer_state(x->a, x->out);
    lr_wipe(&wish, sizeof wish);
}
static void do_power(job *x) {
    lr_config wish = *CONFIG(x->a);
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!read_power(&r, &wish)) bad_value(x->out, r.field);
    else if (store_config(x, &wish, LR_EV_POWER_CHANGED)) answer_state(x->a, x->out);
    lr_wipe(&wish, sizeof wish);
}
static int find_notice(const job *x) { for (int i = 0; i < x->a->store.notice_count; i++) if (!strcmp(x->a->store.notices[i].id, x->out->pending.id)) return i; return -1; }
static void save_notice(job *x, int at) {
    lr_app *a = x->a;
    lr_notice list[LR_NOTICES], one;
    lr_reader r;
    memset(&one, 0, sizeof one);
    one.posted = lr_app_time(a);
    if (at >= 0) lr_copy(one.id, sizeof one.id, x->out->pending.id);
    else { uint8_t raw[4]; a->p->random(a->p->ctx, raw, sizeof raw); one.id[0] = 'n'; one.id[1] = '-'; lr_hex(one.id + 2, raw, sizeof raw); }
    lr_read_begin(&r, x->j, 0, "");
    if (!read_notice(&r, &one, false)) { bad_value(x->out, r.field); return; }
    if (one.expires && ((one.posted && one.expires <= one.posted) || (one.starts && one.expires <= one.starts))) bad_value(x->out, "expires");
    else if (at < 0 && a->store.notice_count >= LR_NOTICES) refuse(x->out, 409, "full");
    else {
        int count = a->store.notice_count;
        memcpy(list, a->store.notices, sizeof list);
        list[at < 0 ? count : at] = one;
        if (!lr_store_notices(STORE(a), list, at < 0 ? count + 1 : count)) not_stored(x->out);
        else { event(a, at < 0 ? LR_EV_NOTICE_ADDED : LR_EV_NOTICE_CHANGED); answer_state(a, x->out); }
    }
    lr_free(one.json);
}
static void do_notice_add(job *x) { save_notice(x, -1); }
static void do_notice_change(job *x) { int at = find_notice(x); if (at < 0) refuse(x->out, 404, "not_found"); else save_notice(x, at); }
static void do_notice_remove(job *x) {
    lr_app *a = x->a;
    int at = find_notice(x);
    if (at < 0) { refuse(x->out, 404, "not_found"); return; }
    lr_notice list[LR_NOTICES];
    memcpy(list, a->store.notices, sizeof list);
    memmove(list + at, list + at + 1, (size_t)(LR_NOTICES - 1 - at) * sizeof list[0]);
    if (!lr_store_notices(STORE(a), list, a->store.notice_count - 1)) { not_stored(x->out); return; }
    event(a, LR_EV_NOTICE_REMOVED);
    answer_state(a, x->out);
}
static void do_home(job *x) {
    lr_home *wish = lr_alloc(sizeof *wish);
    if (!wish) { refuse(x->out, 500, "internal"); return; }
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!read_home(&r, wish)) bad_value(x->out, r.field);
    else if (!lr_store_home(STORE(x->a), wish)) not_stored(x->out);
    else { event(x->a, LR_EV_HOME_CHANGED); answer_state(x->a, x->out); }
    lr_free(wish);
}
static void do_scan(job *x) { x->a->card = x->a->p->card(x->a->p->ctx); lr_packages_scan(&x->a->packages); lr_incoming_read(&x->a->incoming); answer_state(x->a, x->out); }
static void do_incoming_discard(job *x) {
    lr_app *a = x->a;
    if (a->incoming.streaming) { refuse(x->out, 409, "busy"); return; }
    if (!lr_incoming_discard(&a->incoming)) { refuse(x->out, 503, "storage"); return; }
    answer_state(a, x->out);
}
static void do_package(job *x) {
    static const char *const kinds[] = { "private", "public", NULL };
    lr_app *a = x->a;
    char text[65];
    uint8_t sha[32];
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    int wish = lr_read_choice(&r, "visibility", kinds);
    if (!lr_read_text(&r, "manifest_sha256", text, sizeof text, 64, 64) || !lr_unhex(sha, 32, text)) lr_read_bad(&r, "manifest_sha256");
    if (!end_reader(x, &r)) return;
    if (a->card != LR_CARD_OK) { refuse(x->out, 503, "storage"); return; }
    lr_package *one = lr_packages_find(&a->packages, x->out->pending.id);
    if (!one) { refuse(x->out, 404, "not_found"); return; }
    if (wish) {
        const char *why = memcmp(sha, one->manifest_sha, 32) ? "changed" : one->private_class ? "private_package" : one->signature == LR_SIGNED_INVALID ? "bad_signature" : one->damaged ? "damaged" : one->incompatible ? "not_available" : NULL;
        if (why) { refuse(x->out, 409, why); return; }
    }
    if (!lr_packages_approve(&a->packages, one, wish == 1)) { not_stored(x->out); return; }
    if (!wish) event(a, LR_EV_PACKAGE_WITHDRAWN);
    answer_state(a, x->out);
}
/* For good: the files leave the card. The owner saw this very version. */
static void do_package_delete(job *x) {
    lr_app *a = x->a;
    char text[65];
    uint8_t sha[32];
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "manifest_sha256", text, sizeof text, 64, 64) || !lr_unhex(sha, 32, text)) lr_read_bad(&r, "manifest_sha256");
    if (!end_reader(x, &r)) return;
    if (a->card != LR_CARD_OK) { refuse(x->out, 503, "storage"); return; }
    lr_package *one = lr_packages_find(&a->packages, x->out->pending.id);
    if (!one) { refuse(x->out, 404, "not_found"); return; }
    if (memcmp(sha, one->manifest_sha, 32)) { refuse(x->out, 409, "changed"); return; }
    if (!lr_packages_delete(&a->packages, one)) { refuse(x->out, 503, "storage"); return; }
    event(a, LR_EV_PACKAGE_DELETED);
    answer_state(a, x->out);
}
/* The owner may look at what a package holds before guests can. It is data; no page runs from it. */
static void do_package_index(job *x) {
    lr_app *a = x->a;
    if (a->card != LR_CARD_OK) { refuse(x->out, 503, "storage"); return; }
    const lr_package *one = lr_packages_find(&a->packages, x->out->pending.id);
    if (!one) { refuse(x->out, 404, "not_found"); return; }
    if (one->damaged) { refuse(x->out, 409, "damaged"); return; }
    for (int i = 0; i < one->file_count; i++) {
        const lr_package_file *f = &one->files[i];
        if (strcmp(f->path, one->index)) continue;
        if (f->size > INDEX_MOST) { refuse(x->out, 413, "too_large"); return; }
        x->out->status = 200; x->out->type = "application/json"; x->out->csp = PACKAGE_CSP; x->out->cache = "no-store";
        lr_packages_path(&a->packages, one->id, f->path, x->out->file, sizeof x->out->file);
        x->out->offset = 0; x->out->length = f->size;
        return;
    }
    refuse(x->out, 404, "not_found");
}
static void do_activate(job *x) {
    lr_app *a = x->a;
    char version[45], passphrase[516];
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "version", version, sizeof version, 5, 44) || !lr_version_ok(version)) lr_read_bad(&r, "version");
    read_passphrase(&r, "passphrase", passphrase, false);
    if (end_reader(x, &r)) {
        if (a->update.state != LR_UP_READY || strcmp(version, a->update.version)) refuse(x->out, 409, "conflict");
        else if (may(x, passphrase)) {
            if (!lr_store_flag(STORE(a), "reopen", 1) || !lr_store_flag(STORE(a), "trial", 1) || !a->p->update_start(a->p->ctx)) { lr_store_take_flag(STORE(a), "trial"); refuse(x->out, 503, "not_stored"); }
            else { a->update.state = LR_UP_NONE; event(a, LR_EV_UPDATE_STARTED); answer_accepted(x->out, "activate_update", LR_AFTER_RESTART, NULL); }
        }
    }
    lr_wipe(passphrase, sizeof passphrase);
}
static void do_selftest(job *x) { if (!lr_app_selftest(x->a)) { refuse(x->out, 500, "internal"); return; } lr_buf *b = begin_json(x->out, 200); lr_putn(b, x->a->selftest.json.data, x->a->selftest.json.len); }
static void do_report(job *x) {
    lr_app *a = x->a;
    if (!a->selftest.done && !lr_app_selftest(a)) { refuse(x->out, 500, "internal"); return; }
    int public = 0, damaged = a->packages.unreadable;
    for (int i = 0; i < a->packages.count; i++) { lr_package_state s = lr_packages_state(&a->packages, &a->packages.list[i]); public += s == LR_PKG_PUBLIC; damaged += s == LR_PKG_DAMAGED; }
    int all = a->packages.count + a->packages.unreadable;
    lr_buf *b = begin_json(x->out, 200);
    lr_putf(b, "{\"schema\":\"liferaft.diagnostic-report/1\",\"product\":\"" LR_PRODUCT "\",\"firmware\":\"%s\",\"board\":\"%s\",\"capabilities\":", a->p->version, a->p->board);
    put_capabilities(a, b); lr_put(b, ",\"status\":"); put_status(a, b);
    lr_putf(b, ",\"power_mode\":\"%s\",\"counts\":{\"announcements\":%d,\"packages\":%d,\"packages_public\":%d,\"packages_damaged\":%d},\"selftest\":", LR_MODES[CONFIG(a)->power.mode], a->store.notice_count, all > 32 ? 32 : all, public, damaged > 32 ? 32 : damaged);
    lr_putn(b, a->selftest.json.data, a->selftest.json.len); lr_put(b, "}");
}
static void do_log(job *x) {
    lr_buf *b = begin_json(x->out, 200);
    lr_put(b, "{\"schema\":\"liferaft.event-log/1\",\"entries\":[");
    for (int i = x->a->store.log_count - 1; i >= 0; i--) {
        const lr_log_entry *e = &x->a->store.log[i];
        lr_putf(b, "{\"seq\":%lu,\"time\":", (unsigned long)e->seq); lr_put_time(b, e->time); lr_putf(b, ",\"event\":\"%s\"}%s", LR_EVENTS[e->event], i ? "," : "");
    }
    lr_put(b, "]}");
}
static void do_passphrase(job *x) {
    lr_app *a = x->a;
    char old[516], new[516] = "";
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    read_passphrase(&r, "passphrase", old, false);
    read_passphrase(&r, "new_passphrase", new, true);
    if (end_reader(x, &r) && may(x, old)) {
        lr_config wish = *CONFIG(a);
        if (!lr_auth_set_passphrase(a->p, &wish, new)) refuse(x->out, 500, "internal");
        else if (store_config(x, &wish, LR_EV_PASSPHRASE_CHANGED)) { lr_session_end(&a->auth, x->session); answer_state(a, x->out); }
        lr_wipe(&wish, sizeof wish);
    }
    lr_wipe(old, sizeof old); lr_wipe(new, sizeof new);
}
/* Reads {"passphrase":"…"} and checks it. */
static bool confirmed(job *x, char passphrase[516]) {
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    read_passphrase(&r, "passphrase", passphrase, false);
    return end_reader(x, &r) && may(x, passphrase);
}
static void do_new_code(job *x) {
    char passphrase[516], code[LR_CODE_LENGTH + 1];
    if (confirmed(x, passphrase)) {
        lr_config wish = *CONFIG(x->a);
        lr_auth_new_code(x->a->p, &wish, code);
        if (store_config(x, &wish, LR_EV_RECOVERY_CODE_CHANGED)) lr_putf(begin_json(x->out, 200), "{\"schema\":\"liferaft.recovery-code/1\",\"recovery_code\":\"%s\"}", code);
        lr_wipe(&wish, sizeof wish);
    }
    lr_wipe(passphrase, sizeof passphrase); lr_wipe(code, sizeof code);
}
static void do_backup(job *x) {
    lr_app *a = x->a;
    char passphrase[516], hex[33];
    if (confirmed(x, passphrase)) {
        lr_buf plain;
        lr_buf_init(&plain, 29900);
        lr_put(&plain, "{\"hotspot\":"); put_hotspot(&plain, &CONFIG(a)->hotspot, true);
        lr_put(&plain, ",\"region\":"); put_region(&plain, &CONFIG(a)->region);
        lr_put(&plain, ",\"power\":"); put_power(&plain, CONFIG(a));
        const lr_message_rules *m = &a->board.rules;
        lr_putf(&plain, ",\"board\":{\"mode\":\"%s\",\"approve\":%s,\"hours\":%u,\"letters\":%u}", LR_BOARD_MODES[m->mode], m->approve ? "true" : "false", m->hours, m->letters);
        lr_putf(&plain, ",\"safety\":{\"on\":%s}", a->safety.on ? "true" : "false");
        lr_put(&plain, ",\"home\":"); put_home(&plain, a, false);
        lr_put(&plain, ",\"notices\":[");
        for (int i = 0; i < a->store.notice_count; i++) { if (i) lr_put(&plain, ","); lr_put(&plain, a->store.notices[i].json); }
        lr_put(&plain, "]}");
        uint8_t salt[16], nonce[12], key[32], *sealed = plain.failed ? NULL : lr_alloc(plain.len + 16);
        a->p->random(a->p->ctx, salt, sizeof salt);
        a->p->random(a->p->ctx, nonce, sizeof nonce);
        uint32_t rounds = CONFIG(a)->pass_rounds;
        if (!sealed || !lr_slow_hash(a->p, passphrase, salt, sizeof salt, rounds, key) || !lr_seal(key, nonce, plain.data, plain.len, sealed)) refuse(x->out, 500, "internal");
        else {
            event(a, LR_EV_BACKUP_MADE);
            lr_buf *b = begin_json(x->out, 200);
            lr_putf(b, "{\"schema\":\"liferaft.settings-backup/1\",\"firmware\":\"%s\",\"created\":", a->p->version); lr_put_time(b, lr_app_time(a));
            lr_putf(b, ",\"kdf\":\"pbkdf2-sha256\",\"rounds\":%lu,\"salt\":\"", (unsigned long)rounds);
            lr_hex(hex, salt, 16); lr_putf(b, "%s\",\"nonce\":\"", hex); lr_hex(hex, nonce, 12); lr_putf(b, "%s\",\"data\":\"", hex);
            for (size_t i = 0; i < plain.len + 16; i += 16) { size_t n = plain.len + 16 - i < 16 ? plain.len + 16 - i : 16; lr_hex(hex, sealed + i, n); lr_put(b, hex); }
            lr_put(b, "\"}");
        }
        lr_wipe(key, sizeof key); lr_free(sealed); lr_buf_free(&plain);
    }
    lr_wipe(passphrase, sizeof passphrase);
}
static bool restore_plain(job *x, const char *text, size_t len) {
    lr_app *a = x->a;
    lr_token *tokens = lr_alloc(800 * sizeof *tokens);
    lr_json j;
    lr_config wish = *CONFIG(a);
    lr_notice list[LR_NOTICES];
    int count = 0;
    bool ok = false;
    lr_message_rules rules = a->board.rules;
    bool safety_on = a->safety.on;
    lr_home *home = lr_alloc(sizeof *home);
    bool has_home = false;
    memset(list, 0, sizeof list);
    if (tokens && home && lr_json_parse(&j, text, len, tokens, 800)) {
        lr_reader r;
        lr_read_begin(&r, &j, lr_json_get(&j, 0, "hotspot"), ""); ok = read_hotspot(&r, &wish.hotspot, true, true);
        lr_read_begin(&r, &j, lr_json_get(&j, 0, "region"), ""); ok = read_region(&r, &wish.region) && ok;
        lr_read_begin(&r, &j, lr_json_get(&j, 0, "power"), ""); ok = read_power(&r, &wish) && ok;
        int board = lr_json_get(&j, 0, "board");             /* a backup from an older version has none */
        if (board >= 0) { lr_read_begin(&r, &j, board, ""); ok = read_board_rules(&r, &rules) && ok; }
        int safety = lr_json_get(&j, 0, "safety");
        if (safety >= 0) { lr_read_begin(&r, &j, safety, ""); lr_read_bool(&r, "on", &safety_on); ok = lr_read_end(&r) && ok; }
        int shown = lr_json_get(&j, 0, "home");
        if (shown >= 0) { lr_read_begin(&r, &j, shown, ""); has_home = read_home(&r, home); ok = has_home && ok; }
        int notices = lr_json_get(&j, 0, "notices");
        ok = ok && lr_json_is(&j, notices, LR_J_ARRAY) && j.tokens[notices].count <= LR_NOTICES;
        if (ok) for (uint32_t t = (uint32_t)notices + 1; ok && t < j.tokens[notices].next; t = j.tokens[t].next) { lr_read_begin(&r, &j, (int)t, ""); ok = read_notice(&r, &list[count], true); count += ok; }
    }
    if (!ok) refuse_after(x->out, 400, "damaged", "backup", 0);
    else if (!lr_store_notices(STORE(a), list, count) || !lr_messages_set_rules(&a->board, &rules) || !lr_safety_set(&a->safety, safety_on) || (has_home && !lr_store_home(STORE(a), home))) { not_stored(x->out); ok = false; }
    else ok = store_config(x, &wish, LR_EV_BACKUP_RESTORED);
    for (int i = 0; i < count; i++) lr_free(list[i].json);
    lr_free(tokens); lr_free(home); lr_wipe(&wish, sizeof wish);
    return ok;
}
static void do_restore(job *x) {
    lr_app *a = x->a;
    char passphrase[516], text[64];
    uint8_t salt[16], nonce[12], key[32];
    int64_t rounds = 0;
    uint32_t time, wait;
    lr_reader r, b;
    lr_read_begin(&r, x->j, 0, "");
    read_passphrase(&r, "passphrase", passphrase, false);
    lr_read_begin(&b, x->j, lr_read_part(&r, "backup", LR_J_OBJECT), "backup/");
    if (!lr_read_text(&b, "schema", text, sizeof text, 1, 60) || strcmp(text, "liferaft.settings-backup/1")) lr_read_bad(&b, "schema");
    lr_read_text(&b, "firmware", text, sizeof text, 5, 44);
    lr_read_time(&b, "created", &time);
    if (!lr_read_text(&b, "kdf", text, sizeof text, 1, 20) || strcmp(text, "pbkdf2-sha256")) lr_read_bad(&b, "kdf");
    lr_read_int(&b, "rounds", 60000, 300000, &rounds);                      /* more would block a small chip for too long */
    if (!lr_read_text(&b, "salt", text, sizeof text, 32, 32) || !lr_unhex(salt, 16, text)) lr_read_bad(&b, "salt");
    if (!lr_read_text(&b, "nonce", text, sizeof text, 24, 24) || !lr_unhex(nonce, 12, text)) lr_read_bad(&b, "nonce");
    int data = lr_read_part(&b, "data", LR_J_STRING);
    size_t len = data < 0 ? 0 : x->j->tokens[data].end - x->j->tokens[data].start;
    if (len < 34 || len > 60000 || len % 2 || (data >= 0 && x->j->tokens[data].escaped)) lr_read_bad(&b, "data");
    if (end_reader(x, &r) && end_reader(x, &b)) {
        size_t n = len / 2;
        uint8_t *sealed = lr_alloc(n), *plain = lr_alloc(n + 1);
        bool hex = sealed && plain;
        for (size_t i = 0; hex && i < n; i++) { char two[3] = { x->j->text[x->j->tokens[data].start + 2 * i], x->j->text[x->j->tokens[data].start + 2 * i + 1], 0 }; hex = lr_unhex(sealed + i, 1, two); }
        if (!hex) bad_value(x->out, "backup/data");
        else if (lr_auth_waiting(&a->auth, &wait)) refuse_after(x->out, 429, "too_many_tries", NULL, wait);
        else if (!lr_slow_hash(a->p, passphrase, salt, sizeof salt, (uint32_t)rounds, key)) refuse(x->out, 500, "internal");
        else {
            lr_auth_result result = lr_auth_count(&a->auth, lr_unseal(key, nonce, sealed, n, plain), &wait);
            if (!refused_try(x->out, result, wait, "wrong_passphrase") && restore_plain(x, (char *)plain, n - 16)) answer_state(a, x->out);
        }
        if (plain) lr_wipe(plain, n);
        lr_free(plain); lr_free(sealed); lr_wipe(key, sizeof key);
    }
    lr_wipe(passphrase, sizeof passphrase);
}
/* A new password for the owner's own Wi-Fi, made by the chip. It is said once, in this answer. Whoever loses it reads it over the USB cable. */
static void do_owner_wifi(job *x) {
    lr_app *a = x->a;
    char passphrase[516];
    if (confirmed(x, passphrase)) {
        lr_config wish = *CONFIG(a);
        lr_owner_key(a->p, wish.owner_password);
        /* First the note to open the owner's network again. A restart into guest mode would leave the owner without the page. */
        if (!lr_store_flag(STORE(a), "reopen", 1)) not_stored(x->out);
        else if (store_config(x, &wish, LR_EV_OWNER_WIFI_CHANGED)) answer_accepted(x->out, "owner_wifi", LR_AFTER_RESTART, &wish);
        lr_wipe(&wish, sizeof wish);
    }
    lr_wipe(passphrase, sizeof passphrase);
}
static void do_guest_mode(job *x) { answer_accepted(x->out, "guest_mode", LR_AFTER_GUEST_MODE, NULL); }
static void do_restart(job *x) { if (!lr_store_flag(STORE(x->a), "reopen", 1)) not_stored(x->out); else answer_accepted(x->out, "restart", LR_AFTER_RESTART, NULL); }
static void do_reset(job *x) {
    lr_app *a = x->a;
    char word[12], passphrase[516];
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "confirm", word, sizeof word, 1, 10) || strcmp(word, "ERASE")) lr_read_bad(&r, "confirm");
    read_passphrase(&r, "passphrase", passphrase, false);
    if (end_reader(x, &r) && may(x, passphrase)) {
        lr_config next;
        lr_config_fresh(a->p, &next);
        if (a->update.begun) { a->p->update_cancel(a->p->ctx); a->update.begun = false; }
        /* Erases first and answers then. "Done" is never said about something that still has to happen. */
        if (!lr_store_forget(STORE(a), &next)) not_stored(x->out);
        else { lr_messages_open(&a->board, a->p); lr_safety_open(&a->safety, a->p); lr_desk_open(&a->desk, a->p); lr_session_end(&a->auth, NULL); a->time_quality = 0; if (a->p->set_time) a->p->set_time(a->p->ctx, 0); lr_buf_free(&a->selftest.json); a->selftest.done = false; a->update.state = LR_UP_NONE; a->update.version[0] = 0; answer_accepted(x->out, "reset", LR_AFTER_RESTART, &next); }
        lr_wipe(&next, sizeof next);
    }
    lr_wipe(passphrase, sizeof passphrase);
}

/* ---- The message board ---- */
/* Typed by a guest: no control characters (new lines only where allowed), not only spaces, not too many lines. */
static bool guest_words(const char *s, bool lines) {
    int breaks = 0;
    bool any = false;
    for (; *s; s++) {
        unsigned char c = (unsigned char)*s;
        if (c == '\n' && lines) { if (++breaks > 12) return false; continue; }
        if (c < 0x20 || c == 0x7f) return false;
        if (c != ' ') any = true;
    }
    return any;
}
static uint32_t message_number(const char *id) {
    if (strncmp(id, "m-", 2) || !id[2] || strlen(id + 2) > 9 || !all_digits(id + 2)) return 0;
    return (uint32_t)strtoul(id + 2, NULL, 10);
}
static void put_message(lr_buf *b, const lr_messages *m, int at, bool owner, const char *name, const char *text) {
    const lr_message_head *h = &m->heads[at];
    lr_putf(b, "{\"id\":\"m-%lu\",\"posted\":", (unsigned long)h->seq); lr_put_time(b, h->posted);
    lr_put(b, ",\"name\":"); lr_put_text(b, name);
    lr_put(b, ",\"text\":"); lr_put_text(b, text);
    lr_putf(b, ",\"category\":\"%s\",\"reply_to\":", LR_CATEGORIES[h->category]);
    if (h->parent) lr_putf(b, "\"m-%lu\"", (unsigned long)h->parent); else lr_put(b, "null");
    /* Which phone it was is never said, only whether the owner can still stop it. */
    if (owner) lr_putf(b, ",\"state\":\"%s\",\"reports\":%u,\"sender\":\"%s\"", LR_MESSAGE_STATES[h->state], h->reports,
                       !m->sender[at] ? "unknown" : lr_messages_stopped(m, m->sender[at]) ? "stopped" : "known");
    lr_put(b, "}");
}
static void answer_messages(job *x, bool owner, uint32_t before) {
    lr_app *a = x->a;
    lr_messages *m = &a->board;
    int places[LR_MESSAGE_PAGE];
    bool more;
    int n = lr_messages_page(m, before, owner, lr_app_time(a), places, LR_MESSAGE_PAGE, &more);
    char *name = lr_alloc(LR_MESSAGE_NAME_BYTES + 1), *text = lr_alloc(LR_MESSAGE_TEXT_BYTES + 1);
    if (!name || !text) { lr_free(name); lr_free(text); refuse(x->out, 500, "internal"); return; }
    lr_buf *b = begin_json(x->out, 200);
    lr_putf(b, "{\"schema\":\"liferaft.%s/1\",\"mode\":\"%s\",\"approve\":%s,\"letters\":%u,\"messages\":[", owner ? "admin-messages" : "messages",
        LR_BOARD_MODES[m->rules.mode], m->rules.approve ? "true" : "false", m->rules.letters);
    bool first = true;
    for (int i = 0; i < n; i++) {
        if (!lr_messages_read(m, places[i], name, text)) continue;
        if (!first) lr_put(b, ",");
        first = false;
        put_message(b, m, places[i], owner, name, text);
    }
    lr_put(b, "],\"older\":");
    if (more && n) lr_putf(b, "%lu}", (unsigned long)m->heads[places[n - 1]].seq); else lr_put(b, "null}");
    lr_free(name); lr_free(text);
}
static void messages_page(job *x, bool owner) {
    const char *id = x->out->pending.id;
    uint32_t before = 0;
    if (id[0]) {
        if (strlen(id) > 9 || !all_digits(id) || !(before = (uint32_t)strtoul(id, NULL, 10))) { refuse(x->out, 404, "not_found"); return; }
    }
    answer_messages(x, owner, before);
}
static bool board_ok(job *x, lr_post_result r, uint32_t wait) {
    switch (r) {
    case LR_POSTED: return true;
    case LR_POST_CLOSED: refuse(x->out, 409, "not_available"); break;
    case LR_POST_STOPPED: refuse(x->out, 403, "forbidden"); break;
    case LR_POST_SLOW: refuse_after(x->out, 429, "busy", NULL, wait); break;
    case LR_POST_FULL: refuse(x->out, 409, "full"); break;
    case LR_POST_NOT_FOUND: refuse(x->out, 404, "not_found"); break;
    default: not_stored(x->out);
    }
    return false;
}
static void do_messages(job *x) {
    if (x->a->board.rules.mode == LR_BOARD_CLOSED) refuse(x->out, 409, "not_available"); else messages_page(x, false);
}
static void do_post(job *x) {
    lr_app *a = x->a;
    lr_messages *m = &a->board;
    if (m->rules.mode != LR_BOARD_OPEN) { refuse(x->out, 409, "not_available"); return; }
    char schema[32], reply[16], *name = lr_alloc(LR_MESSAGE_NAME_BYTES + 1), *text = lr_alloc(LR_MESSAGE_TEXT_BYTES + 1);
    if (!name || !text) { refuse(x->out, 500, "internal"); goto done; }
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "schema", schema, sizeof schema, 1, 31) || strcmp(schema, "liferaft.message-post/1")) lr_read_bad(&r, "schema");
    if (!lr_read_text(&r, "name", name, LR_MESSAGE_NAME_BYTES + 1, 1, LR_MESSAGE_NAME) || !guest_words(name, false)) lr_read_bad(&r, "name");
    if (!lr_read_text(&r, "text", text, LR_MESSAGE_TEXT_BYTES + 1, 1, m->rules.letters) || !guest_words(text, true)) lr_read_bad(&r, "text");
    int category = lr_read_choice(&r, "category", LR_CATEGORIES);
    lr_read_nullable(&r, "reply_to", reply, sizeof reply);
    uint32_t parent = reply[0] ? message_number(reply) : 0;
    if (reply[0] && !parent) lr_read_bad(&r, "reply_to");
    if (!end_reader(x, &r)) goto done;
    uint32_t seq = 0, wait = 0;
    lr_post_result posted = lr_messages_post(m, x->out->pending.from, lr_app_time(a), parent, (uint8_t)category, name, text, &seq, &wait);
    if (board_ok(x, posted, wait)) {
        lr_buf *b = begin_json(x->out, 200);
        lr_putf(b, "{\"schema\":\"liferaft.message-posted/1\",\"id\":\"m-%lu\",\"state\":\"%s\"}", (unsigned long)seq, m->rules.approve ? "waiting" : "visible");
    }
done:
    lr_free(name); lr_free(text);
}
static void do_report_message(job *x) {
    uint32_t seq = message_number(x->out->pending.id), wait = 0;
    if (!seq) { refuse(x->out, 404, "not_found"); return; }
    lr_post_result reported = lr_messages_report(&x->a->board, x->out->pending.from, lr_app_time(x->a), seq, &wait);
    if (board_ok(x, reported, wait)) {
        lr_buf *b = begin_json(x->out, 200);
        lr_putf(b, "{\"schema\":\"liferaft.message-reported/1\",\"id\":\"m-%lu\"}", (unsigned long)seq);
    }
}
static int message_at(const job *x) { uint32_t seq = message_number(x->out->pending.id); return seq ? lr_messages_find(&x->a->board, seq) : -1; }
static void do_admin_messages(job *x) { messages_page(x, true); }
static void do_message_change(job *x) {
    static const char *const states[] = { "visible", "hidden", NULL };
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    int state = lr_read_choice(&r, "state", states);
    if (!end_reader(x, &r)) return;
    int at = message_at(x);
    if (at < 0) refuse(x->out, 404, "not_found");
    else if (!lr_messages_set_state(&x->a->board, at, state == 0 ? LR_MSG_VISIBLE : LR_MSG_HIDDEN)) not_stored(x->out);
    else answer_messages(x, true, 0);
}
static void do_message_remove(job *x) {
    int at = message_at(x);
    if (at < 0) refuse(x->out, 404, "not_found");
    else if (!lr_messages_remove(&x->a->board, at)) not_stored(x->out);
    else answer_messages(x, true, 0);
}
static void do_messages_clear(job *x) {
    if (!lr_messages_clear(&x->a->board)) { not_stored(x->out); return; }
    event(x->a, LR_EV_BOARD_CLEARED);
    answer_messages(x, true, 0);
}
static void do_stop_sender(job *x) {
    int at = message_at(x);
    if (at < 0) refuse(x->out, 404, "not_found");
    else if (!lr_messages_stop_sender(&x->a->board, at)) refuse(x->out, 409, "not_available");
    else answer_messages(x, true, 0);
}
static void do_board(job *x) {
    lr_message_rules wish;
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!read_board_rules(&r, &wish)) bad_value(x->out, r.field);
    else if (!lr_messages_set_rules(&x->a->board, &wish)) not_stored(x->out);
    else { event(x->a, LR_EV_BOARD_CHANGED); answer_state(x->a, x->out); }
}

/* ---- "Are you OK?" ---- */
static uint32_t safety_number(const char *id) {
    if (strncmp(id, "s-", 2) || !id[2] || strlen(id + 2) > 9 || !all_digits(id + 2)) return 0;
    return (uint32_t)strtoul(id + 2, NULL, 10);
}
static void answer_safety(job *x) {
    lr_app *a = x->a;
    lr_safety *s = &a->safety;
    int places[LR_SAFETY];
    int n = lr_safety_list(s, lr_app_time(a), places);
    char *name = lr_alloc(LR_SAFETY_NAME_BYTES + 1), *note = lr_alloc(LR_SAFETY_NOTE_BYTES + 1);
    if (!name || !note) { lr_free(name); lr_free(note); refuse(x->out, 500, "internal"); return; }
    lr_buf *b = begin_json(x->out, 200);
    lr_putf(b, "{\"schema\":\"liferaft.admin-safety/1\",\"on\":%s,\"answers\":[", s->on ? "true" : "false");
    bool first = true;
    for (int i = 0; i < n; i++) {
        if (!lr_safety_read(s, places[i], name, note)) continue;
        if (!first) lr_put(b, ",");
        first = false;
        const lr_safety_head *h = &s->heads[places[i]];
        lr_putf(b, "{\"id\":\"s-%lu\",\"time\":", (unsigned long)h->seq); lr_put_time(b, h->time);
        lr_putf(b, ",\"status\":\"%s\",\"name\":", LR_SAFETY_STATUSES[h->status]); lr_put_text(b, name);
        lr_put(b, ",\"note\":"); lr_put_text(b, note);
        lr_put(b, "}");
    }
    lr_put(b, "]}");
    lr_free(name); lr_free(note);
}
static void do_safety_post(job *x) {
    lr_app *a = x->a;
    if (!a->safety.on) { refuse(x->out, 409, "not_available"); return; }
    char schema[32], token_hex[2 * LR_SAFETY_TOKEN + 1];
    char *name = lr_alloc(LR_SAFETY_NAME_BYTES + 1), *note = lr_alloc(LR_SAFETY_NOTE_BYTES + 1);
    uint8_t token[LR_SAFETY_TOKEN];
    if (!name || !note) { refuse(x->out, 500, "internal"); goto done; }
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "schema", schema, sizeof schema, 1, 31) || strcmp(schema, "liferaft.safety-post/1")) lr_read_bad(&r, "schema");
    if (!lr_read_text(&r, "token", token_hex, sizeof token_hex, 2 * LR_SAFETY_TOKEN, 2 * LR_SAFETY_TOKEN) || !lr_unhex(token, LR_SAFETY_TOKEN, token_hex)) lr_read_bad(&r, "token");
    if (!lr_read_text(&r, "name", name, LR_SAFETY_NAME_BYTES + 1, 1, LR_SAFETY_NAME) || !guest_words(name, false)) lr_read_bad(&r, "name");
    int status = lr_read_choice(&r, "status", LR_SAFETY_STATUSES);
    if (!lr_read_text(&r, "note", note, LR_SAFETY_NOTE_BYTES + 1, 0, LR_SAFETY_NOTE) || (note[0] && !guest_words(note, false))) lr_read_bad(&r, "note");
    if (!end_reader(x, &r)) goto done;
    uint32_t wait = 0, now = lr_app_time(a);
    lr_post_result posted = lr_safety_post(&a->safety, x->out->pending.from, now, token, (uint8_t)status, name, note, &wait);
    if (board_ok(x, posted, wait)) {
        lr_buf *b = begin_json(x->out, 200);
        lr_putf(b, "{\"schema\":\"liferaft.safety-posted/1\",\"status\":\"%s\",\"time\":", LR_SAFETY_STATUSES[status]); lr_put_time(b, now); lr_put(b, "}");
    }
done:
    lr_free(name); lr_free(note);
}
static void do_safety_list(job *x) { answer_safety(x); }
static void do_safety_rules(job *x) {
    lr_reader r;
    bool on = false;
    lr_read_begin(&r, x->j, 0, "");
    lr_read_bool(&r, "on", &on);
    if (!end_reader(x, &r)) return;
    if (!lr_safety_set(&x->a->safety, on)) not_stored(x->out);
    else { event(x->a, LR_EV_SAFETY_CHANGED); answer_state(x->a, x->out); }
}
static void do_safety_remove(job *x) {
    uint32_t seq = safety_number(x->out->pending.id);
    int at = seq ? lr_safety_find(&x->a->safety, seq) : -1;
    if (at < 0) refuse(x->out, 404, "not_found");
    else if (!lr_safety_remove(&x->a->safety, at)) not_stored(x->out);
    else answer_safety(x);
}
static void do_safety_clear(job *x) {
    if (!lr_safety_clear(&x->a->safety)) { not_stored(x->out); return; }
    event(x->a, LR_EV_SAFETY_CLEARED);
    answer_safety(x);
}

/* ---- The owner's supplies and notes. ---- */
static uint32_t numbered(const char *id, char letter) {
    if (id[0] != letter || id[1] != '-' || !id[2] || strlen(id + 2) > 9 || !all_digits(id + 2)) return 0;
    return (uint32_t)strtoul(id + 2, NULL, 10);
}
static void answer_supplies(job *x) {
    lr_desk *s = &x->a->desk;
    int places[LR_SUPPLIES];
    int n = lr_supply_list(s, places);
    char *name = lr_alloc(LR_SUPPLY_NAME_BYTES + 1), *unit = lr_alloc(LR_SUPPLY_UNIT_BYTES + 1);
    if (!name || !unit) { lr_free(name); lr_free(unit); refuse(x->out, 500, "internal"); return; }
    lr_buf *b = begin_json(x->out, 200);
    lr_put(b, "{\"schema\":\"liferaft.admin-supplies/1\",\"supplies\":[");
    bool first = true;
    for (int i = 0; i < n; i++) {
        if (!lr_supply_read(s, places[i], name, unit)) continue;
        if (!first) lr_put(b, ",");
        first = false;
        const lr_supply_head *h = &s->supplies[places[i]];
        lr_putf(b, "{\"id\":\"u-%lu\",\"name\":", (unsigned long)h->seq); lr_put_text(b, name);
        lr_put(b, ",\"unit\":"); lr_put_text(b, unit);
        lr_putf(b, ",\"have\":%lu,\"use\":%lu,\"counted\":", (unsigned long)h->have, (unsigned long)h->use); lr_put_time(b, h->counted);
        lr_put(b, "}");
    }
    lr_put(b, "]}");
    lr_free(name); lr_free(unit);
}
/* Reads what a supply is and keeps it at this place. */
static void keep_supply(job *x, int at) {
    char *name = lr_alloc(LR_SUPPLY_NAME_BYTES + 1), *unit = lr_alloc(LR_SUPPLY_UNIT_BYTES + 1);
    if (!name || !unit) { lr_free(name); lr_free(unit); refuse(x->out, 500, "internal"); return; }
    lr_reader r;
    int64_t have = 0, use = 0;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "name", name, LR_SUPPLY_NAME_BYTES + 1, 1, LR_SUPPLY_NAME) || !guest_words(name, false)) lr_read_bad(&r, "name");
    if (!lr_read_text(&r, "unit", unit, LR_SUPPLY_UNIT_BYTES + 1, 0, LR_SUPPLY_UNIT) || (unit[0] && !guest_words(unit, false))) lr_read_bad(&r, "unit");
    lr_read_int(&r, "have", 0, LR_SUPPLY_MOST, &have);
    lr_read_int(&r, "use", 0, LR_SUPPLY_MOST, &use);
    if (end_reader(x, &r)) {
        if (!lr_supply_save(&x->a->desk, at, name, unit, (uint32_t)have, (uint32_t)use, lr_app_time(x->a))) not_stored(x->out);
        else answer_supplies(x);
    }
    lr_free(name); lr_free(unit);
}
static int supply_at(job *x) {
    uint32_t seq = numbered(x->out->pending.id, 'u');
    return seq ? lr_supply_find(&x->a->desk, seq) : -1;
}
static void do_supplies(job *x) { answer_supplies(x); }
static void do_supply_add(job *x) {
    int at = lr_supply_find(&x->a->desk, 0);
    if (at < 0) refuse(x->out, 409, "full"); else keep_supply(x, at);
}
static void do_supply_change(job *x) {
    int at = supply_at(x);
    if (at < 0) refuse(x->out, 404, "not_found"); else keep_supply(x, at);
}
static void do_supply_remove(job *x) {
    int at = supply_at(x);
    if (at < 0) refuse(x->out, 404, "not_found");
    else if (!lr_supply_remove(&x->a->desk, at)) not_stored(x->out);
    else answer_supplies(x);
}
/* Notes, newest first, a page at a time. before is 0 for the newest page. */
static void answer_notes(job *x, uint32_t before) {
    lr_desk *s = &x->a->desk;
    int places[LR_NOTES];
    int n = lr_note_list(s, places), i = 0, shown = 0;
    while (before && i < n && s->notes[places[i]].seq >= before) i++;
    char *text = lr_alloc(LR_NOTE_BYTES + 1);
    if (!text) { refuse(x->out, 500, "internal"); return; }
    lr_buf *b = begin_json(x->out, 200);
    lr_put(b, "{\"schema\":\"liferaft.admin-notes/1\",\"notes\":[");
    for (; i < n && shown < LR_NOTE_PAGE; i++) {
        if (!lr_note_read(s, places[i], text)) continue;
        if (shown++) lr_put(b, ",");
        const lr_note_head *h = &s->notes[places[i]];
        lr_putf(b, "{\"id\":\"n-%lu\",\"time\":", (unsigned long)h->seq); lr_put_time(b, h->time);
        lr_put(b, ",\"text\":"); lr_put_text(b, text);
        lr_put(b, "}");
    }
    lr_put(b, "],\"older\":");
    if (i < n && shown) lr_putf(b, "%lu}", (unsigned long)s->notes[places[i - 1]].seq); else lr_put(b, "null}");
    lr_free(text);
}
static void do_notes(job *x) {
    const char *id = x->out->pending.id;
    uint32_t before = 0;
    if (id[0] && (strlen(id) > 9 || !all_digits(id) || !(before = (uint32_t)strtoul(id, NULL, 10)))) { refuse(x->out, 404, "not_found"); return; }
    answer_notes(x, before);
}
static void do_note_add(job *x) {
    char *text = lr_alloc(LR_NOTE_BYTES + 1);
    if (!text) { refuse(x->out, 500, "internal"); return; }
    lr_reader r;
    lr_read_begin(&r, x->j, 0, "");
    if (!lr_read_text(&r, "text", text, LR_NOTE_BYTES + 1, 1, LR_NOTE) || !guest_words(text, true)) lr_read_bad(&r, "text");
    if (end_reader(x, &r)) {
        if (!lr_note_add(&x->a->desk, text, lr_app_time(x->a))) not_stored(x->out);
        else answer_notes(x, 0);
    }
    lr_free(text);
}
static void do_note_remove(job *x) {
    uint32_t seq = numbered(x->out->pending.id, 'n');
    int at = seq ? lr_note_find(&x->a->desk, seq) : -1;
    if (at < 0) refuse(x->out, 404, "not_found");
    else if (!lr_note_remove(&x->a->desk, at)) not_stored(x->out);
    else answer_notes(x, 0);
}
static void do_notes_clear(job *x) {
    if (!lr_notes_clear(&x->a->desk)) not_stored(x->out);
    else answer_notes(x, 0);
}

/* ---- The list of addresses. An address that isn't here for the current network doesn't exist. ---- */
enum { OPEN = 1, BODY = 2, UPDATE_FILE = 4, PACKAGE_FILE = 8 };
static const struct { uint8_t surface, flags; const char *method, *path; void (*run)(job *); } ROUTES[] = {
    { GUEST, 0, "GET", "/api/v1/public/bootstrap", do_catalog },
    { GUEST, 0, "GET", "/api/v1/public/messages", do_messages },
    { GUEST, 0, "GET", "/api/v1/public/messages-before/*", do_messages },
    { GUEST, BODY, "POST", "/api/v1/public/messages", do_post },
    { GUEST, 0, "POST", "/api/v1/public/reports/*", do_report_message },
    { GUEST, BODY, "POST", "/api/v1/public/safety", do_safety_post },
    { SETUP, 0, "GET", "/api/v1/setup/status", do_setup_status },
    { SETUP, BODY, "POST", "/api/v1/setup/commit", do_setup_commit },
    { ADMIN, OPEN, "GET", "/api/v1/admin/session", do_session },
    { ADMIN, OPEN | BODY, "POST", "/api/v1/admin/session", do_sign_in },
    { ADMIN, OPEN | BODY, "POST", "/api/v1/admin/recover", do_recover },
    { ADMIN, 0, "DELETE", "/api/v1/admin/session", do_sign_out },
    { ADMIN, 0, "GET", "/api/v1/admin/state", do_state },
    { ADMIN, 0, "GET", "/api/v1/admin/guest-access", do_guest_access },
    { ADMIN, BODY, "PUT", "/api/v1/admin/hotspot", do_hotspot },
    { ADMIN, BODY, "PUT", "/api/v1/admin/region", do_region },
    { ADMIN, BODY, "PUT", "/api/v1/admin/power", do_power },
    { ADMIN, 0, "GET", "/api/v1/admin/messages", do_admin_messages },
    { ADMIN, 0, "GET", "/api/v1/admin/messages-before/*", do_admin_messages },
    { ADMIN, BODY, "PUT", "/api/v1/admin/messages/*", do_message_change },
    { ADMIN, 0, "DELETE", "/api/v1/admin/messages/*", do_message_remove },
    { ADMIN, 0, "DELETE", "/api/v1/admin/messages", do_messages_clear },
    { ADMIN, 0, "POST", "/api/v1/admin/stop-sender/*", do_stop_sender },
    { ADMIN, BODY, "PUT", "/api/v1/admin/board", do_board },
    { ADMIN, 0, "GET", "/api/v1/admin/safety", do_safety_list },
    { ADMIN, BODY, "PUT", "/api/v1/admin/safety", do_safety_rules },
    { ADMIN, 0, "DELETE", "/api/v1/admin/safety/*", do_safety_remove },
    { ADMIN, 0, "DELETE", "/api/v1/admin/safety", do_safety_clear },
    { ADMIN, 0, "GET", "/api/v1/admin/supplies", do_supplies },
    { ADMIN, BODY, "POST", "/api/v1/admin/supplies", do_supply_add },
    { ADMIN, BODY, "PUT", "/api/v1/admin/supplies/*", do_supply_change },
    { ADMIN, 0, "DELETE", "/api/v1/admin/supplies/*", do_supply_remove },
    { ADMIN, 0, "GET", "/api/v1/admin/notes", do_notes },
    { ADMIN, 0, "GET", "/api/v1/admin/notes-before/*", do_notes },
    { ADMIN, BODY, "POST", "/api/v1/admin/notes", do_note_add },
    { ADMIN, 0, "DELETE", "/api/v1/admin/notes/*", do_note_remove },
    { ADMIN, 0, "DELETE", "/api/v1/admin/notes", do_notes_clear },
    { ADMIN, BODY, "PUT", "/api/v1/admin/home", do_home },
    { ADMIN, BODY, "POST", "/api/v1/admin/announcements", do_notice_add },
    { ADMIN, BODY, "PUT", "/api/v1/admin/announcements/*", do_notice_change },
    { ADMIN, 0, "DELETE", "/api/v1/admin/announcements/*", do_notice_remove },
    { ADMIN, 0, "POST", "/api/v1/admin/packages/scan", do_scan },
    { ADMIN, BODY, "PUT", "/api/v1/admin/packages/*", do_package },
    { ADMIN, BODY, "DELETE", "/api/v1/admin/packages/*", do_package_delete },
    { ADMIN, 0, "GET", "/api/v1/admin/package-index/*", do_package_index },
    { ADMIN, PACKAGE_FILE, "POST", "/api/v1/admin/incoming/*", NULL },   /* from this byte of the .lrpack file on */
    { ADMIN, 0, "DELETE", "/api/v1/admin/incoming", do_incoming_discard },
    { ADMIN, UPDATE_FILE, "POST", "/api/v1/admin/firmware", NULL },
    { ADMIN, BODY, "POST", "/api/v1/admin/firmware/activate", do_activate },
    { ADMIN, 0, "POST", "/api/v1/admin/selftest", do_selftest },
    { ADMIN, 0, "GET", "/api/v1/admin/report", do_report },
    { ADMIN, 0, "GET", "/api/v1/admin/log", do_log },
    { ADMIN, BODY, "PUT", "/api/v1/admin/passphrase", do_passphrase },
    { ADMIN, BODY, "POST", "/api/v1/admin/recovery-code", do_new_code },
    { ADMIN, BODY, "POST", "/api/v1/admin/owner-wifi", do_owner_wifi },
    { ADMIN, BODY, "POST", "/api/v1/admin/backup", do_backup },
    { ADMIN, BODY, "POST", "/api/v1/admin/restore", do_restore },
    { ADMIN, 0, "POST", "/api/v1/admin/guest-mode", do_guest_mode },
    { ADMIN, 0, "POST", "/api/v1/admin/restart", do_restart },
    { ADMIN, BODY, "POST", "/api/v1/admin/reset", do_reset },
};
static bool matches(const char *pattern, const char *path, char id[41]) {
    size_t len = strlen(pattern);
    id[0] = 0;
    if (pattern[len - 1] != '*') return !strcmp(pattern, path);
    if (strncmp(pattern, path, len - 1)) return false;
    const char *rest = path + len - 1;
    size_t n = strspn(rest, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-");
    return n && n <= 40 && !rest[n] && lr_copy(id, 41, rest);
}
static bool starts(const char *text, const char *with) { return text && !strncmp(text, with, strlen(with)); }
static bool media(const char *type, const char *wanted) { size_t n = strlen(wanted); return type && !strncmp(type, wanted, n) && (!type[n] || type[n] == ';' || type[n] == ' '); }
static bool own_host(const lr_app *a, const char *host) {
    if (!host) return false;
    char name[32];
    size_t n = strcspn(host, ":");
    if (n >= sizeof name) return false;
    for (size_t i = 0; i < n; i++) name[i] = host[i] >= 'A' && host[i] <= 'Z' ? (char)(host[i] + 32) : host[i];
    name[n] = 0;
    return !strcmp(name, "liferaft") || !strcmp(name, "liferaft.local") || !strcmp(name, a->p->address) || (a->extra_host && !strcmp(name, a->extra_host));
}
static bool own_origin(const lr_request *q) { return !q->origin || (starts(q->origin, "http://") && q->host && !strcmp(q->origin + 7, q->host)); }

/* "bytes=5-", "bytes=5-9" or "bytes=-5". 0: ignore, 1: use, -1: outside the file */
static int read_range(const char *text, uint32_t size, uint32_t *offset, uint32_t *length) {
    if (!starts(text, "bytes=") || strchr(text, ',')) return 0;
    const char *p = text + 6;
    char *end;
    if (*p == '-') { if (p[1] < '0' || p[1] > '9') return 0; unsigned long long n = strtoull(p + 1, &end, 10); if (*end) return 0; if (!n || !size) return -1; if (n > size) n = size; *offset = size - (uint32_t)n; *length = (uint32_t)n; return 1; }
    if (*p < '0' || *p > '9') return 0;
    unsigned long long from = strtoull(p, &end, 10), to = size ? size - 1ull : 0;
    if (*end++ != '-') return 0;
    if (*end) { if (*end < '0' || *end > '9') return 0; to = strtoull(end, &end, 10); if (*end || to < from) return 0; }
    if (from >= size) return -1;
    if (to >= size) to = size - 1ull;
    *offset = (uint32_t)from; *length = (uint32_t)(to - from + 1);
    return 1;
}
static void answer_content(lr_app *a, const lr_request *q, lr_answer *out) {
    char id[41];
    const char *rest = q->path + 9, *slash = strchr(rest, '/');
    size_t n = slash ? (size_t)(slash - rest) : 0;
    if (strcmp(q->method, "GET") && strcmp(q->method, "HEAD")) { refuse(out, 405, "method"); return; }
    if (n < 1 || n > 40 || CONFIG(a)->power.mode == LR_MODE_CRITICAL) { refuse(out, 404, "not_found"); return; }
    memcpy(id, rest, n); id[n] = 0;
    const lr_package_file *f = lr_package_id_ok(id) && lr_file_path_ok(slash + 1) ? lr_packages_public_file(&a->packages, id, slash + 1) : NULL;
    if (!f) { refuse(out, 404, "not_found"); return; }
    bool download = false;
    out->status = 200;
    out->type = lr_content_type(f->path, &download);
    /* Browsers can't show a PDF inside a sandbox. It gets a policy without any source instead. */
    out->csp = !strcmp(out->type, "application/pdf") ? "default-src 'none'" : PACKAGE_CSP;
    out->cache = "no-cache";
    out->etag[0] = '"'; lr_hex(out->etag + 1, f->sha, 8); strcat(out->etag, "\"");
    if (download) { const char *name = strrchr(f->path, '/'); lr_copy(out->name, sizeof out->name, name ? name + 1 : f->path); }
    if (q->known_etag && !strcmp(q->known_etag, out->etag)) { out->status = 304; return; }
    lr_packages_path(&a->packages, id, f->path, out->file, sizeof out->file);
    out->offset = 0; out->length = f->size;
    int range = q->range ? read_range(q->range, f->size, &out->offset, &out->length) : 0;
    if (range < 0) { refuse(out, 416, "bad_request"); snprintf(out->range, sizeof out->range, "bytes */%lu", (unsigned long)f->size); out->file[0] = 0; return; }
    if (range > 0) { out->status = 206; snprintf(out->range, sizeof out->range, "bytes %lu-%lu/%lu", (unsigned long)out->offset, (unsigned long)(out->offset + out->length - 1), (unsigned long)f->size); }
}
static bool answer_page(const lr_request *q, int surfaces, lr_answer *out) {
    if (strcmp(q->method, "GET") && strcmp(q->method, "HEAD")) return false;
    for (int i = 0; i < LR_ASSET_COUNT; i++) {
        const lr_asset *f = &LR_ASSETS[i];
        if (!(f->surfaces & surfaces) || strcmp(f->url, q->path)) continue;
        out->status = 200; out->type = f->type; out->csp = f->csp;
        out->cache = f->forever ? "public, max-age=31536000, immutable" : "no-cache";
        lr_copy(out->etag, sizeof out->etag, f->etag);
        if (q->known_etag && !strcmp(q->known_etag, f->etag)) out->status = 304; else out->asset = f;
        return true;
    }
    return false;
}
static void go_to(lr_answer *out, const char *where) { out->status = 302; out->cache = "no-store"; out->type = "text/plain"; lr_copy(out->location, sizeof out->location, where); }

static int surfaces_now(const lr_app *a, lr_net net) { return GUEST | (net == LR_NET_OWNER ? CONFIG(a)->provisioned ? ADMIN : SETUP : 0); }
lr_plan lr_app_begin(lr_app *a, const lr_request *q, lr_answer *out) {
    memset(out, 0, sizeof *out);
    out->pending.route = -1; out->pending.session = -1;
    bool owner = q->net == LR_NET_OWNER;
    int surfaces = surfaces_now(a, q->net);
    if (strncmp(q->path, "/api/", 5)) {
        /* Phones ask well-known addresses whether there is internet. They get the portal, never a made-up yes. */
        if (!own_host(a, q->host)) { go_to(out, LR_HOME); return LR_ANSWERED; }
        if (!strncmp(q->path, "/content/", 9)) { answer_content(a, q, out); return LR_ANSWERED; }
        if (owner && !strcmp(q->path, "/")) { go_to(out, surfaces & SETUP ? "/setup" : "/admin"); return LR_ANSWERED; }
        if (!answer_page(q, surfaces, out)) refuse(out, 404, "not_found");
        return LR_ANSWERED;
    }
    bool known = false;
    int at = -1;
    for (int i = 0; i < (int)(sizeof ROUTES / sizeof ROUTES[0]) && at < 0; i++) {
        if (!(ROUTES[i].surface & surfaces) || !matches(ROUTES[i].path, q->path, out->pending.id)) continue;
        known = true;
        if (!strcmp(q->method, ROUTES[i].method) || (!strcmp(q->method, "HEAD") && !strcmp(ROUTES[i].method, "GET"))) at = i;
    }
    if (at < 0) { refuse(out, known ? 405 : 404, known ? "method" : "not_found"); return LR_ANSWERED; }
    bool writes = strcmp(ROUTES[at].method, "GET") != 0;
    int flags = ROUTES[at].flags;
    if ((ROUTES[at].surface != GUEST || writes) && (!own_host(a, q->host) || !own_origin(q))) { refuse(out, 403, "forbidden"); return LR_ANSWERED; }
    if (writes && (!q->mark || strcmp(q->mark, "1"))) { refuse(out, 403, "forbidden"); return LR_ANSWERED; }
    lr_session *s = ROUTES[at].surface == ADMIN ? lr_session_find(&a->auth, q->cookie) : NULL;
    if (ROUTES[at].surface == ADMIN && !(flags & OPEN)) {
        if (!s) { refuse(out, 401, "not_signed_in"); return LR_ANSWERED; }
        if (writes && (!q->token || strlen(q->token) != 64 || !lr_same(q->token, s->token, 64))) { refuse(out, 403, "forbidden"); return LR_ANSWERED; }
    }
    if (s) a->owner_last = up(a);
    out->pending.route = at;
    out->pending.from = q->from;
    if (s) { out->pending.session = (int)(s - a->auth.sessions); memcpy(out->pending.session_id, s->id_hash, sizeof s->id_hash); }
    if (flags & BODY) {
        if (!media(q->type, "application/json")) { refuse(out, 415, "wrong_type"); return LR_ANSWERED; }
        if (q->length > (ROUTES[at].surface == GUEST ? GUEST_BODY_MOST : LR_BODY_MOST)) { refuse(out, 413, "too_large"); return LR_ANSWERED; }
        return LR_WANTS_BODY;
    }
    if (flags & UPDATE_FILE) {
        if (!media(q->type, "application/octet-stream")) { refuse(out, 415, "wrong_type"); return LR_ANSWERED; }
        if (!a->p->update_slots) { refuse(out, 409, "not_available"); return LR_ANSWERED; }
        if (a->incoming.streaming) { refuse(out, 409, "busy"); return LR_ANSWERED; }
        if (a->update.state == LR_UP_TRIAL || a->update.state == LR_UP_RECEIVING) { refuse(out, 409, "conflict"); return LR_ANSWERED; }
        if (q->length > 0x300000) { refuse(out, 413, "too_large"); return LR_ANSWERED; }
        memset(&a->update, 0, sizeof a->update);
        a->update.state = LR_UP_RECEIVING;
        a->update.total = q->length;
        a->stream = LR_STREAM_UPDATE;
        return LR_WANTS_UPDATE;
    }
    if (flags & PACKAGE_FILE) {
        if (!media(q->type, "application/octet-stream")) { refuse(out, 415, "wrong_type"); return LR_ANSWERED; }
        const char *from = out->pending.id;
        if (strspn(from, "0123456789") != strlen(from)) { refuse(out, 404, "not_found"); return LR_ANSWERED; }
        if (a->update.state == LR_UP_RECEIVING) { refuse(out, 409, "busy"); return LR_ANSWERED; }
        if (!lr_incoming_begin(&a->incoming, strtoull(from, NULL, 10), q->length)) { refuse(out, a->incoming.status, a->incoming.error); return LR_ANSWERED; }
        a->stream = LR_STREAM_PACKAGE;
        return LR_WANTS_UPDATE;
    }
    job x = { a, s, NULL, out };
    ROUTES[at].run(&x);
    finish(out);
    return LR_ANSWERED;
}
void lr_app_body(lr_app *a, const char *body, size_t len, lr_answer *out) {
    lr_json j;
    lr_token *tokens = lr_alloc(256 * sizeof *tokens);
    const lr_pending *was = &out->pending;
    int at = was->route;
    /* While the body was coming, another request may have signed out, or somebody else may have become the owner. */
    lr_session *s = was->session >= 0 ? &a->auth.sessions[was->session] : NULL;
    if (s && (!s->open || memcmp(s->id_hash, was->session_id, sizeof s->id_hash))) s = NULL;
    job x = { a, s, &j, out };
    if (at < 0 || !tokens) refuse(out, 500, "internal");
    else if (!(ROUTES[at].surface & surfaces_now(a, LR_NET_OWNER))) refuse(out, 404, "not_found");
    else if (ROUTES[at].surface == ADMIN && !(ROUTES[at].flags & OPEN) && !s) refuse(out, 401, "not_signed_in");
    else if (!lr_json_parse(&j, body, len, tokens, 256) || !lr_json_is(&j, 0, LR_J_OBJECT)) refuse(out, 400, "bad_request");
    else { ROUTES[at].run(&x); finish(out); }
    out->pending.route = -1;
    lr_free(tokens);
}

/* ---- Update file ---- */
static bool update_no(lr_app *a, int status, const char *error) { a->update.error = error; a->update.status = status; return false; }
bool lr_app_update_data(lr_app *a, const uint8_t *data, size_t len) {
    if (a->stream == LR_STREAM_PACKAGE) return lr_incoming_data(&a->incoming, data, len);
    if (a->update.state != LR_UP_RECEIVING || a->update.error) return false;
    size_t before = a->update.got;
    if (before < LR_UPDATE_HEAD) {
        size_t take = LR_UPDATE_HEAD - before < len ? LR_UPDATE_HEAD - before : len;
        memcpy(a->update.head + before, data, take);
        data += take; len -= take; a->update.got += take;
        if (a->update.got < LR_UPDATE_HEAD) return true;
        lr_update_facts f;
        if (!lr_update_read(a->update.head, LR_UPDATE_HEAD, &f) || !lr_version_ok(f.version)) return update_no(a, 400, "damaged");
        if (strcmp(f.project, LR_PROJECT) || strcmp(f.board, a->p->board)) return update_no(a, 400, "wrong_board");
        if (lr_version_compare(f.version, a->p->version) <= 0) return update_no(a, 409, "old_version");
        lr_copy(a->update.version, sizeof a->update.version, f.version);
        if (!a->p->update_begin(a->p->ctx, a->update.total)) return update_no(a, 503, "not_stored");
        a->update.begun = true;
        if (!a->p->update_write(a->p->ctx, a->update.head, LR_UPDATE_HEAD)) return update_no(a, 503, "not_stored");
    }
    a->update.got += len;
    if (len && !a->p->update_write(a->p->ctx, data, len)) return update_no(a, 503, "not_stored");
    return true;
}
void lr_app_update_end(lr_app *a, bool complete, lr_answer *out) {
    if (a->stream == LR_STREAM_PACKAGE) {                     /* a cut-off upload is kept, and goes on later */
        a->stream = LR_STREAM_NONE;
        lr_incoming_end(&a->incoming);
        if (a->incoming.error) refuse(out, a->incoming.status, a->incoming.error);
        else answer_state(a, out);
        finish(out);
        return;
    }
    a->stream = LR_STREAM_NONE;
    if (!a->update.error && (!complete || a->update.got < LR_UPDATE_HEAD || a->update.got != a->update.total)) update_no(a, 400, "damaged");
    if (!a->update.error) {
        a->update.begun = false;
        lr_update_result r = a->p->update_end(a->p->ctx);
        if (r == LR_UPDATE_BAD_SIGNATURE) update_no(a, 400, "bad_signature");
        else if (r != LR_UPDATE_OK) update_no(a, r == LR_UPDATE_DAMAGED ? 400 : 503, r == LR_UPDATE_DAMAGED ? "damaged" : "not_stored");
    }
    if (a->update.begun) { a->p->update_cancel(a->p->ctx); a->update.begun = false; }
    if (a->update.error) { int status = a->update.status; const char *error = a->update.error; memset(&a->update, 0, sizeof a->update); event(a, LR_EV_UPDATE_REFUSED); refuse(out, status, error); return; }
    a->update.state = LR_UP_READY;
    event(a, LR_EV_UPDATE_STORED);
    answer_state(a, out);
    finish(out);
}

/* ---- Outside of requests ---- */
static void read_deployment(lr_app *a) {
    static const char *const modes[] = { "STANDALONE", "MANAGED", "COMMUNITY", "GIFT", "DEMONSTRATION", "PRIVATE_RECOVERY", NULL };
    char *text = lr_alloc(2048);
    lr_token tokens[24];
    lr_json j;
    lr_copy(a->deployment, sizeof a->deployment, "STANDALONE");
    int len = text ? a->p->load(a->p->ctx, "@deployment", text, 2047) : -1;
    if (len > 0 && lr_json_parse(&j, text, (size_t)len, tokens, 24)) {
        lr_reader r;
        char schema[40];
        int64_t n;
        lr_config wish = *CONFIG(a);
        lr_read_begin(&r, &j, 0, "");
        bool ok = lr_read_text(&r, "schema", schema, sizeof schema, 1, 39) && !strcmp(schema, "liferaft.deployment/1");
        int mode = lr_read_choice(&r, "mode", modes);
        if (lr_read_has(&r, "profile")) { char id[41]; ok = lr_read_text(&r, "profile", id, sizeof id, 1, 40) && lr_package_id_ok(id) && ok; }
        if (lr_read_has(&r, "hotspot_access")) { int v = lr_read_choice(&r, "hotspot_access", LR_ACCESS); if (v >= 0) wish.hotspot.open = (uint8_t)v; }
        if (lr_read_has(&r, "max_guests") && lr_read_int(&r, "max_guests", 1, 10, &n)) wish.hotspot.max_guests = (uint8_t)n;
        if (lr_read_has(&r, "power_mode")) { int v = lr_read_choice(&r, "power_mode", LR_MODES); if (v >= 0) wish.power.mode = (uint8_t)v; }
        if (lr_read_end(&r) && ok && mode >= 0) { lr_copy(a->deployment, sizeof a->deployment, modes[mode]); if (!wish.provisioned && memcmp(&wish, CONFIG(a), sizeof wish)) lr_store_config(STORE(a), &wish); }
        lr_wipe(&wish, sizeof wish);
    }
    lr_free(text);
}
bool lr_app_open(lr_app *a, const lr_platform *p, const uint8_t *publisher_key) {
    memset(a, 0, sizeof *a);
    a->p = p;
    if (!lr_store_open(STORE(a), p)) return false;
    lr_auth_open(&a->auth, STORE(a));
    lr_messages_open(&a->board, p);
    lr_safety_open(&a->safety, p);
    lr_desk_open(&a->desk, p);
    lr_packages_open(&a->packages, STORE(a), publisher_key);
    lr_incoming_open(&a->incoming, &a->packages);
    uint8_t raw[4];
    p->random(p->ctx, raw, sizeof raw);
    lr_hex(a->boot, raw, sizeof raw);
    uint32_t kept = p->kept_time ? p->kept_time(p->ctx) : 0;
    if (kept >= 1700000000u) { a->time_base = (int64_t)kept - up(a); a->time_quality = 1; }
    read_deployment(a);
    if (lr_store_take_flag(STORE(a), "reopen") && CONFIG(a)->provisioned) lr_app_open_owner_network(a);
    a->card = p->card(p->ctx);
    lr_packages_scan(&a->packages);
    lr_incoming_read(&a->incoming);
    bool plugged_in = !p->button && !strcmp(p->start_reason, "power");
    lr_power_begin(&a->power, plugged_in || !strcmp(p->start_reason, "button"));
    if (plugged_in && CONFIG(a)->provisioned) {
        uint32_t starts = lr_store_take_flag(STORE(a), "starts") + 1;
        if (starts >= LR_QUICK_STARTS) lr_app_open_owner_network(a); else a->counting = lr_store_flag(STORE(a), "starts", starts);
    }
    event(a, LR_EV_STARTED);
    return true;
}
void lr_app_close(lr_app *a) { lr_incoming_close(&a->incoming); lr_packages_clear(&a->packages); lr_buf_free(&a->selftest.json); lr_store_close(STORE(a)); lr_wipe(a, sizeof *a); }
bool lr_app_background(lr_app *a) {
    if (a->counting && up(a) >= LR_QUICK_SECONDS) { a->counting = false; lr_store_take_flag(STORE(a), "starts"); }
    lr_card_state card = a->p->card(a->p->ctx);
    if (card != a->card) { a->card = card; lr_packages_scan(&a->packages); lr_incoming_read(&a->incoming); }
    lr_messages_tidy(&a->board, lr_app_time(a));              /* one old message at a time */
    lr_safety_tidy(&a->safety, lr_app_time(a));
    lr_incoming_news news = a->card == LR_CARD_OK ? lr_incoming_step(&a->incoming, 32768) : LR_IN_IDLE;
    if (news == LR_IN_TAKEN) event(a, LR_EV_PACKAGE_RECEIVED);
    else if (news == LR_IN_BAD) event(a, LR_EV_PACKAGE_DAMAGED);
    bool checking = a->card == LR_CARD_OK && lr_packages_step(&a->packages, 32768, lr_app_time(a));
    return checking || news == LR_IN_WORKING;
}
void lr_app_open_owner_network(lr_app *a) { if (!a->owner_open) event(a, LR_EV_OWNER_NETWORK_OPENED); a->owner_open = true; a->owner_last = up(a); }
void lr_app_close_owner_network(lr_app *a) { a->owner_open = false; lr_session_end(&a->auth, NULL); lr_power_extend(&a->power, up(a), LR_AWAKE_SECONDS); }
lr_power_wish lr_app_power(lr_app *a) {
    if (a->owner_open && up(a) - a->owner_last >= LR_IDLE_SECONDS && !lr_session_any(&a->auth)) lr_app_close_owner_network(a);
    bool due = lr_power_maintenance(CONFIG(a), lr_app_time(a));
    if (due && !a->maintained && !a->owner_open) lr_app_open_owner_network(a);
    a->maintained = due;
    return lr_power_decide(&a->power, CONFIG(a), a->owner_open, up(a), lr_app_time(a));
}
bool lr_app_conserve(lr_app *a) {
    lr_config wish = *CONFIG(a);
    if (!wish.provisioned) return false;
    wish.power.mode = LR_MODE_CONSERVATION;
    bool ok = lr_store_config(STORE(a), &wish);
    if (ok) event(a, LR_EV_POWER_CHANGED);
    lr_wipe(&wish, sizeof wish);
    return ok;
}
void lr_app_update_result(lr_app *a, bool works) { event(a, works ? LR_EV_UPDATE_CONFIRMED : LR_EV_UPDATE_RETURNED); }
static lr_check_result check(lr_app *a, const char *id, char *detail, size_t cap) {
    if (!strcmp(id, "builtin_files")) {
        for (int i = 0; i < LR_ASSET_COUNT; i++) { uint8_t sha[32]; lr_sha_of(lr_asset_bytes + LR_ASSETS[i].offset, LR_ASSETS[i].length, sha); if (memcmp(sha, LR_ASSETS[i].sha, 32)) return LR_CHECK_FAIL; }
        snprintf(detail, cap, "%d", LR_ASSET_COUNT);
        return LR_CHECK_PASS;
    }
    if (!strcmp(id, "settings")) return lr_store_check(STORE(a)) ? LR_CHECK_PASS : LR_CHECK_FAIL;
    if (!strcmp(id, "time")) return a->time_quality == 2 ? LR_CHECK_PASS : LR_CHECK_WARN;
    if (!strcmp(id, "random")) { uint8_t x[16], y[16]; a->p->random(a->p->ctx, x, 16); a->p->random(a->p->ctx, y, 16); return memcmp(x, y, 16) ? LR_CHECK_PASS : LR_CHECK_FAIL; }
    if (!strcmp(id, "card")) return a->card == LR_CARD_OK ? LR_CHECK_PASS : a->card == LR_CARD_NONE ? LR_CHECK_NONE : LR_CHECK_FAIL;
    if (!strcmp(id, "packages")) { bool bad = a->packages.unreadable > 0; for (int i = 0; i < a->packages.count; i++) bad |= a->packages.list[i].damaged; return bad ? LR_CHECK_WARN : a->packages.count ? LR_CHECK_PASS : LR_CHECK_NONE; }
    if (!strcmp(id, "battery")) return LR_CHECK_NONE;
    return a->p->check(a->p->ctx, id, detail, cap);
}
bool lr_app_selftest(lr_app *a) {
    static const char *const ids[] = { "builtin_files", "settings", "memory", "random", "time", "hotspot", "name_service", "card", "packages", "update_slot", "battery" };
    static const char *const words[] = { "pass", "fail", "warn", "none" };
    lr_buf list;
    lr_buf_init(&list, 4096);
    bool passed = true;
    for (size_t i = 0; i < sizeof ids / sizeof ids[0]; i++) {
        char detail[81] = "";
        lr_check_result r = check(a, ids[i], detail, sizeof detail);
        passed &= r != LR_CHECK_FAIL;
        lr_putf(&list, "%s{\"id\":\"%s\",\"result\":\"%s\"", i ? "," : "", ids[i], words[r]);
        if (detail[0]) { lr_put(&list, ",\"detail\":"); lr_put_text(&list, detail); }
        lr_put(&list, "}");
        if (a->p->yield) a->p->yield(a->p->ctx);
    }
    lr_buf_free(&a->selftest.json);
    lr_buf *b = &a->selftest.json;
    lr_buf_init(b, 4096);
    a->selftest.at = lr_app_time(a);
    lr_put(b, "{\"schema\":\"liferaft.selftest/1\",\"at\":"); lr_put_time(b, a->selftest.at);
    lr_putf(b, ",\"passed\":%s,\"checks\":[", passed ? "true" : "false");
    if (!list.failed && list.data) lr_putn(b, list.data, list.len);
    lr_put(b, "]}");
    a->selftest.done = !b->failed && !list.failed;
    a->selftest.passed = passed;
    lr_buf_free(&list);
    return a->selftest.done;
}
void lr_app_hello(lr_app *a, const char *network, lr_buf *b) {
    lr_putf(b, "LIFERAFT {\"type\":\"hello\",\"protocol\":1,\"product\":\"" LR_PRODUCT "\",\"firmware\":\"%s\",\"board\":\"%s\",\"label\":\"%s\",\"address\":\"%s\"", a->p->version, a->p->board, CONFIG(a)->label, a->p->address);
    lr_putf(b, ",\"provisioned\":%s,\"network\":\"%s\"}", CONFIG(a)->provisioned ? "true" : "false", network);
}
void lr_app_serial(lr_app *a, const char *line, const char *network, lr_buf *b) {
    if (strncmp(line, "LIFERAFT? ", 10)) return;                      /* not for us */
    const char *what = line + 10;
    if (!strcmp(what, "hello")) lr_app_hello(a, network, b);
    else if (!strcmp(what, "owner-network")) {
        if (strcmp(network, "owner")) { lr_put(b, "LIFERAFT {\"type\":\"error\",\"error\":\"owner_network_closed\"}"); return; }
        lr_put(b, "LIFERAFT {\"type\":\"owner-network\","); put_field(b, "ssid", CONFIG(a)->owner_ssid); lr_put(b, ","); put_field(b, "password", CONFIG(a)->owner_password); lr_put(b, "}");
    } else if (!strcmp(what, "open-owner-network")) { lr_app_open_owner_network(a); lr_put(b, "LIFERAFT {\"type\":\"ok\",\"action\":\"open-owner-network\"}"); }
    else lr_put(b, "LIFERAFT {\"type\":\"error\",\"error\":\"unknown_command\"}");
}
