#include "lr_config.h"
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include "lr_crypto.h"
#include "lr_json.h"

const char *const LR_MODES[] = { "DOCKED", "STANDBY", "STORAGE", "EMERGENCY", "CONSERVATION", "CRITICAL", "TRAVEL", "BALANCED", "SCHEDULED", NULL };
const char *const LR_ACCESS[] = { "password", "open", NULL };
const char *const LR_TOPICS[] = { "first_aid", "water", "food", "power", "shelter", "comms", "maps", "guides", "calculators", "reference", "downloads", "games", "checklists", "meet", NULL };
const char *const LR_THEMES[] = { "harbor", "forest", "indigo", NULL };
_Static_assert(sizeof LR_TOPICS / sizeof *LR_TOPICS == LR_TOPIC_COUNT + 1, "topic count");
const char *const LR_EVENTS[] = {
    "", "started", "setup_done", "signed_in", "sign_in_failed", "signed_out", "recovered", "recovery_failed", "passphrase_changed", "recovery_code_changed", "hotspot_changed",
    "power_changed", "notice_added", "notice_changed", "notice_removed", "package_published", "package_withdrawn", "package_damaged", "update_stored", "update_refused",
    "update_started", "update_confirmed", "update_returned", "backup_made", "backup_restored", "owner_network_opened", "owner_wifi_changed",
    "board_changed", "board_cleared", "home_changed", "package_deleted", "package_received", "safety_changed", "safety_cleared"
};
static const char KEY_LETTERS[] = "abcdefghjkmnpqrstuvwxyz23456789";   /* no letters that look alike */

typedef struct { uint32_t kind, length, checksum; } head;
enum { KIND_CONFIG = 0x4C524301, KIND_NOTICE = 0x4C524E01, KIND_APPROVALS = 0x4C524101, KIND_LOG = 0x4C524C01, KIND_TRIES = 0x4C525401, KIND_FLAG = 0x4C524601, KIND_HOURS = 0x4C524801, KIND_HOME = 0x4C525801 };
#define CONFIG_BYTES offsetof(lr_config, hours)
_Static_assert(CONFIG_BYTES == 320, "Minis in use have settings of this size");

int lr_record_read(const lr_platform *p, const char *key, uint32_t kind, void *out, size_t cap) {
    size_t size = sizeof(head) + cap;
    uint8_t *raw = lr_alloc(size);
    if (!raw) return -1;
    int len = p->load(p->ctx, key, raw, size), found = -1;
    head h;
    if (len >= (int)sizeof h) {
        memcpy(&h, raw, sizeof h);
        if (h.kind == kind && h.length == (size_t)len - sizeof h && h.length <= cap && h.checksum == lr_crc32(raw + sizeof h, h.length)) { memcpy(out, raw + sizeof h, h.length); found = (int)h.length; }
    }
    lr_wipe(raw, size); lr_free(raw);
    return found;
}
bool lr_record_write(const lr_platform *p, const char *key, uint32_t kind, const void *data, size_t len) {
    size_t size = sizeof(head) + len;
    uint8_t *raw = lr_alloc(2 * size);
    if (!raw) return false;
    head h = { kind, (uint32_t)len, lr_crc32(data, len) };
    memcpy(raw, &h, sizeof h);
    memcpy(raw + sizeof h, data, len);
    bool ok = p->save(p->ctx, key, raw, size) && p->load(p->ctx, key, raw + size, size) == (int)size && !memcmp(raw, raw + size, size);
    lr_wipe(raw, 2 * size); lr_free(raw);
    return ok;
}

void lr_owner_key(const lr_platform *p, char out[17]) { lr_random_letters(p, KEY_LETTERS, out, 16); }
void lr_config_fresh(const lr_platform *p, lr_config *c) {
    memset(c, 0, sizeof *c);
    lr_random_letters(p, "0123456789ABCDEF", c->label, 4);
    uint8_t id[16];
    char hex[33];
    p->random(p->ctx, id, sizeof id);
    id[6] = (uint8_t)((id[6] & 0x0F) | 0x40);
    id[8] = (uint8_t)((id[8] & 0x3F) | 0x80);
    lr_hex(hex, id, sizeof id);
    snprintf(c->device_id, sizeof c->device_id, "%.8s-%.4s-%.4s-%.4s-%.12s", hex, hex + 8, hex + 12, hex + 16, hex + 20);
    snprintf(c->owner_ssid, sizeof c->owner_ssid, "Life Raft Owner %s", c->label);
    lr_owner_key(p, c->owner_password);
    lr_copy(c->hotspot.ssid, sizeof c->hotspot.ssid, "Life Raft Guest");
    lr_random_letters(p, KEY_LETTERS, c->hotspot.password, 10);
    c->hotspot.max_guests = 8; c->hotspot.channel = 6; c->hotspot.session_minutes = 120;
    c->power = (lr_power_plan){ .mode = LR_MODE_EMERGENCY, .storage_hours = 24, .on_minutes = 15, .period_minutes = 60, .standby_minutes = 30 };
    c->hours = (lr_hours){ .start = 0, .minutes = 720, .maintenance = LR_NEVER };
}
static bool hours_sane(const lr_hours *h) { return h->start < 1440 && h->minutes >= 5 && h->minutes <= 1440 && (h->maintenance < 1440 || h->maintenance == LR_NEVER); }
static bool config_sane(const lr_config *c) {
    return c->provisioned <= 1 && memchr(c->label, 0, sizeof c->label) && memchr(c->device_id, 0, sizeof c->device_id) && memchr(c->owner_ssid, 0, sizeof c->owner_ssid)
        && strnlen(c->owner_password, sizeof c->owner_password) == 16 && memchr(c->hotspot.ssid, 0, sizeof c->hotspot.ssid) && c->hotspot.ssid[0] && memchr(c->hotspot.password, 0, sizeof c->hotspot.password)
        && (c->hotspot.open || strlen(c->hotspot.password) >= 8) && c->hotspot.max_guests >= 1 && c->hotspot.max_guests <= 10
        && memchr(c->region.country, 0, sizeof c->region.country) && memchr(c->region.number, 0, sizeof c->region.number) && c->power.mode <= LR_MODE_SCHEDULED && hours_sane(&c->hours) && c->power.on_minutes < c->power.period_minutes;
}

static const char *notice_key(int i, char out[8]) { snprintf(out, 8, "notice%u", (unsigned)i % 10u); return out; }
typedef struct { char id[11]; uint8_t urgent; uint32_t posted, expires; } notice_head;
static void drop_notices(lr_store *s) { for (int i = 0; i < s->notice_count; i++) lr_free(s->notices[i].json); memset(s->notices, 0, sizeof s->notices); s->notice_count = 0; }

/* When a notice starts, from the form that was stored. 0 when it starts at once. */
static uint32_t notice_starts(const char *text, size_t len) {
    lr_token *tokens = lr_alloc(128 * sizeof *tokens);
    lr_json j;
    int64_t v = 0;
    if (tokens && lr_json_parse(&j, text, len, tokens, 128)) {
        int t = lr_json_get(&j, 0, "starts");
        if (t >= 0 && (!lr_json_integer(&j, t, &v) || v < 0 || v > UINT32_MAX)) v = 0;
    }
    lr_free(tokens);
    return (uint32_t)v;
}

/* The stored form: this, then the name, the welcome text and the featured entries. The twelve topics that 0.1.0-alpha.9 knows
   have their bit in hidden; later ones have theirs in spare, which older versions ignore, so they still read the record. */
#define FIRST_TOPICS 12
_Static_assert(LR_TOPIC_COUNT <= FIRST_TOPICS + 8, "spare has room for eight more topics");
typedef struct { uint8_t theme, featured_count, name_len, spare; uint16_t hidden, welcome_len; } home_head;
#define HOME_MOST (sizeof(home_head) + LR_HOME_NAME_BYTES + LR_WELCOME_BYTES + LR_FEATURED * (LR_REF_BYTES + 1))

static void load_home(lr_store *s) {
    uint8_t *raw = lr_alloc(HOME_MOST);
    home_head h;
    int len = raw ? lr_record_read(s->p, "home", KIND_HOME, raw, HOME_MOST) : -1;
    memset(&s->home, 0, sizeof s->home);
    if (len >= (int)sizeof h) {
        memcpy(&h, raw, sizeof h);
        uint32_t hidden = h.hidden | (uint32_t)h.spare << FIRST_TOPICS;
        size_t need = sizeof h + h.name_len + h.welcome_len + (size_t)h.featured_count * (LR_REF_BYTES + 1);
        if (h.theme < 3 && h.featured_count <= LR_FEATURED && h.name_len <= LR_HOME_NAME_BYTES && h.welcome_len <= LR_WELCOME_BYTES
            && hidden < 1u << LR_TOPIC_COUNT && (size_t)len >= need) {
            const uint8_t *at = raw + sizeof h;
            s->home.theme = h.theme; s->home.hidden = (uint16_t)hidden; s->home.featured_count = h.featured_count;
            memcpy(s->home.name, at, h.name_len); at += h.name_len;
            memcpy(s->home.welcome, at, h.welcome_len); at += h.welcome_len;
            for (int i = 0; i < h.featured_count; i++, at += LR_REF_BYTES + 1) { memcpy(s->home.featured[i], at, LR_REF_BYTES + 1); s->home.featured[i][LR_REF_BYTES] = 0; }
        }
    }
    lr_free(raw);
}

bool lr_store_home(lr_store *s, const lr_home *wish) {
    home_head h = { wish->theme, wish->featured_count, (uint8_t)strnlen(wish->name, LR_HOME_NAME_BYTES), (uint8_t)(wish->hidden >> FIRST_TOPICS),
                    (uint16_t)(wish->hidden & ((1u << FIRST_TOPICS) - 1)), (uint16_t)strnlen(wish->welcome, LR_WELCOME_BYTES) };
    if (h.theme >= 3 || h.featured_count > LR_FEATURED || wish->hidden >= 1u << LR_TOPIC_COUNT) return false;
    size_t size = sizeof h + h.name_len + h.welcome_len + (size_t)h.featured_count * (LR_REF_BYTES + 1);
    uint8_t *raw = lr_alloc(size);
    if (!raw) return false;
    uint8_t *at = raw;
    memcpy(at, &h, sizeof h); at += sizeof h;
    memcpy(at, wish->name, h.name_len); at += h.name_len;
    memcpy(at, wish->welcome, h.welcome_len); at += h.welcome_len;
    for (int i = 0; i < h.featured_count; i++, at += LR_REF_BYTES + 1) memcpy(at, wish->featured[i], LR_REF_BYTES + 1);
    bool ok = lr_record_write(s->p, "home", KIND_HOME, raw, size);
    lr_free(raw);
    if (ok) s->home = *wish;
    return ok;
}

bool lr_store_open(lr_store *s, const lr_platform *p) {
    memset(s, 0, sizeof *s);
    s->p = p;
    lr_config found;
    lr_hours hours;
    lr_config_fresh(p, &found);                              /* for the hours, when there are none yet */
    if (lr_record_read(p, "hours", KIND_HOURS, &hours, sizeof hours) == (int)sizeof hours && hours_sane(&hours)) found.hours = hours;
    if (lr_record_read(p, "config", KIND_CONFIG, &found, CONFIG_BYTES) == (int)CONFIG_BYTES && found.power.mode <= LR_MODE_TRAVEL && config_sane(&found)) {
        if (found.power.mode == LR_MODE_EMERGENCY && (found.hours.mode == LR_MODE_BALANCED || found.hours.mode == LR_MODE_SCHEDULED)) found.power.mode = found.hours.mode;
        s->config = found;
    }
    else {
        lr_config fresh;
        lr_config_fresh(p, &fresh);
        if (!lr_store_config(s, &fresh)) return false;
    }
    lr_wipe(&found, sizeof found);
    size_t room = sizeof(notice_head) + LR_NOTICE_BYTES;
    uint8_t *raw = lr_alloc(room);
    if (!raw) return false;
    for (int i = 0; i < LR_NOTICES; i++) {
        char key[8];
        int len = lr_record_read(p, notice_key(i, key), KIND_NOTICE, raw, room);
        if (len <= (int)sizeof(notice_head)) continue;
        notice_head h;
        memcpy(&h, raw, sizeof h);
        lr_notice *n = &s->notices[s->notice_count];
        size_t text = (size_t)len - sizeof h;
        n->json = lr_alloc(text + 1);
        if (!n->json) break;
        memcpy(n->json, raw + sizeof h, text);
        n->json[text] = 0;
        memcpy(n->id, h.id, sizeof n->id); n->id[10] = 0; n->level = h.urgent; n->posted = h.posted; n->expires = h.expires; n->starts = notice_starts(n->json, text);
        s->notice_count++;
    }
    lr_free(raw);
    int len = lr_record_read(p, "approved", KIND_APPROVALS, s->approvals, sizeof s->approvals);
    s->approval_count = len > 0 && len % (int)sizeof(lr_approval) == 0 ? len / (int)sizeof(lr_approval) : 0;
    for (int i = 0; i < s->approval_count; i++) s->approvals[i].id[40] = 0;
    len = lr_record_read(p, "log", KIND_LOG, s->log, sizeof s->log);
    s->log_count = len > 0 && len % (int)sizeof(lr_log_entry) == 0 ? len / (int)sizeof(lr_log_entry) : 0;
    for (int i = 0; i < s->log_count; i++) if (s->log[i].event == 0 || s->log[i].event >= LR_EV_COUNT) { s->log_count = 0; break; }
    if (lr_record_read(p, "tries", KIND_TRIES, &s->tries, sizeof s->tries) != (int)sizeof s->tries) memset(&s->tries, 0, sizeof s->tries);
    load_home(s);
    return true;
}
void lr_store_close(lr_store *s) { drop_notices(s); lr_wipe(s, sizeof *s); }
bool lr_store_config(lr_store *s, const lr_config *wish) {
    lr_config copy = *wish;
    /* An older version doesn't know the newer modes. It finds "always on" and keeps everything else. */
    bool newer = copy.power.mode > LR_MODE_TRAVEL;
    copy.hours.mode = newer ? copy.power.mode : 0;
    bool ok = config_sane(&copy);
    lr_hours old;
    if (ok && (lr_record_read(s->p, "hours", KIND_HOURS, &old, sizeof old) != (int)sizeof old || memcmp(&old, &copy.hours, sizeof old))) ok = lr_record_write(s->p, "hours", KIND_HOURS, &copy.hours, sizeof copy.hours);
    if (newer) copy.power.mode = LR_MODE_EMERGENCY;
    ok = ok && lr_record_write(s->p, "config", KIND_CONFIG, &copy, CONFIG_BYTES);
    if (newer) copy.power.mode = copy.hours.mode;
    if (ok) s->config = copy;
    lr_wipe(&copy, sizeof copy);
    return ok;
}
bool lr_store_notices(lr_store *s, const lr_notice *list, int count) {
    if (count > LR_NOTICES) return false;
    lr_notice copies[LR_NOTICES];
    memset(copies, 0, sizeof copies);
    bool ok = true;
    for (int i = 0; ok && i < count; i++) {
        size_t text = strlen(list[i].json);
        size_t size = sizeof(notice_head) + text;
        uint8_t *raw = text <= LR_NOTICE_BYTES ? lr_alloc(size) : NULL;
        copies[i] = list[i];
        copies[i].json = raw ? lr_alloc(text + 1) : NULL;
        if (!copies[i].json) { lr_free(raw); ok = false; break; }
        memcpy(copies[i].json, list[i].json, text);
        notice_head h;
        memset(&h, 0, sizeof h);
        memcpy(h.id, list[i].id, sizeof h.id); h.urgent = list[i].level; h.posted = list[i].posted; h.expires = list[i].expires;
        memcpy(raw, &h, sizeof h);
        memcpy(raw + sizeof h, list[i].json, text);
        char key[8];
        /* What didn't change isn't written again: flash wears out. */
        bool same = i < s->notice_count && !strcmp(s->notices[i].json, list[i].json) && !strcmp(s->notices[i].id, list[i].id);
        ok = same || lr_record_write(s->p, notice_key(i, key), KIND_NOTICE, raw, size);
        lr_free(raw);
    }
    for (int i = count; ok && i < s->notice_count; i++) { char key[8]; ok = s->p->save(s->p->ctx, notice_key(i, key), NULL, 0); }
    if (!ok) { for (int i = 0; i < count; i++) lr_free(copies[i].json); return false; }
    drop_notices(s);
    memcpy(s->notices, copies, sizeof copies);
    s->notice_count = count;
    return true;
}
bool lr_store_approvals(lr_store *s) {
    if (!s->approval_count) return s->p->save(s->p->ctx, "approved", NULL, 0);
    return lr_record_write(s->p, "approved", KIND_APPROVALS, s->approvals, (size_t)s->approval_count * sizeof(lr_approval));
}
bool lr_store_tries(lr_store *s) { return s->tries.wrong ? lr_record_write(s->p, "tries", KIND_TRIES, &s->tries, sizeof s->tries) : s->p->save(s->p->ctx, "tries", NULL, 0); }
void lr_store_event(lr_store *s, lr_event event, uint32_t time) {
    uint32_t seq = s->log_count ? s->log[s->log_count - 1].seq + 1 : 1;
    if (s->log_count == LR_LOG) { memmove(s->log, s->log + 1, sizeof s->log - sizeof s->log[0]); s->log_count--; }
    s->log[s->log_count++] = (lr_log_entry){ seq, time, event };
    lr_record_write(s->p, "log", KIND_LOG, s->log, (size_t)s->log_count * sizeof s->log[0]);
}
bool lr_store_flag(lr_store *s, const char *key, uint32_t v) { return lr_record_write(s->p, key, KIND_FLAG, &v, sizeof v); }
uint32_t lr_store_take_flag(lr_store *s, const char *key) {
    uint32_t v = 0;
    if (lr_record_read(s->p, key, KIND_FLAG, &v, sizeof v) != (int)sizeof v) return 0;
    s->p->save(s->p->ctx, key, NULL, 0);
    return v;
}
bool lr_store_forget(lr_store *s, lr_config *next) {
    const lr_platform *p = s->p;
    if (!p->erase_all(p->ctx)) return false;
    drop_notices(s);
    lr_wipe(&s->config, sizeof s->config);
    s->approval_count = 0; s->log_count = 0; s->tries.wrong = 0; s->tries.wait = 0;
    memset(&s->home, 0, sizeof s->home);
    return lr_store_config(s, next);
}
bool lr_store_check(lr_store *s) {
    uint32_t v;
    s->p->random(s->p->ctx, (uint8_t *)&v, sizeof v);
    return lr_store_flag(s, "test", v) && lr_store_take_flag(s, "test") == v && s->p->load(s->p->ctx, "test", &v, sizeof v) < 0;
}
