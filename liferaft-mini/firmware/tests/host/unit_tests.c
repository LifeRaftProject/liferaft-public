/* Unit tests of the firmware's portable part. Needs an empty folder for a card:  unit_tests FOLDER [seconds of random input] */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include "lr_app.h"
#include "lr_board.h"
#include "lr_button.h"
#include "lr_dns.h"
#include "lr_guests.h"
#include "lr_incoming.h"
#include "lr_json.h"

static int passed, failed;
#define CHECK(name, ok) do { if (ok) passed++; else { failed++; printf("  - %s (line %d)\n", name, __LINE__); } } while (0)

/* ---- A device made of memory, with switches for faults ---- */
#define KEPT 100
static struct { char key[16]; uint8_t *data; size_t len; } kv[KEPT];
static uint32_t now, seed = 1; static bool memory_broken; static lr_card_state card_now;
static uint32_t rnd(void) { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; return seed; }
static void m_random(void *c, uint8_t *o, size_t n) { (void)c; while (n--) *o++ = (uint8_t)(rnd() >> 11); }
static uint32_t m_uptime(void *c) { (void)c; return now; }
static int m_find(const char *key) { for (int i = 0; i < KEPT; i++) if (kv[i].data && !strcmp(kv[i].key, key)) return i; return -1; }
static int m_load(void *c, const char *key, void *out, size_t cap) { (void)c; int i = m_find(key); if (i < 0 || kv[i].len > cap) return -1; memcpy(out, kv[i].data, kv[i].len); return (int)kv[i].len; }
static bool m_save(void *c, const char *key, const void *d, size_t n) {
    (void)c; if (memory_broken) return false;
    int i = m_find(key); if (i >= 0) { free(kv[i].data); kv[i].data = NULL; } if (!n) return true;
    for (i = 0; kv[i].data; i++) {} snprintf(kv[i].key, 16, "%s", key); kv[i].data = malloc(n); memcpy(kv[i].data, d, n); kv[i].len = n; return true;
}
static bool m_erase(void *c) { (void)c; if (memory_broken) return false; for (int i = 0; i < KEPT; i++) { free(kv[i].data); kv[i].data = NULL; } return true; }
static lr_card_state m_card(void *c) { (void)c; return card_now; }
static uint64_t card_total = 1000, card_left = 1000;
static bool m_space(void *c, uint64_t *t, uint64_t *l) { (void)c; *t = card_total; *l = card_left; return true; }
static void m_memory(void *c, uint32_t *a, uint32_t *b, uint32_t *d) { (void)c; *a = *b = *d = 5; }
static bool m_yes(void *c) { (void)c; return true; } static bool m_begin(void *c, size_t n) { (void)c; (void)n; return true; } static bool m_write(void *c, const void *d, size_t n) { (void)c; (void)d; (void)n; return true; }
static lr_update_result end_result; static lr_update_result m_end(void *c) { (void)c; return end_result; } static void m_cancel(void *c) { (void)c; }
static lr_check_result m_check(void *c, const char *i, char *d, size_t n) { (void)c; (void)i; (void)d; (void)n; return LR_CHECK_PASS; }
static lr_platform P = { .board = LR_BOARD_ID, .address = LR_ADDRESS, .version = "0.2.0-beta.2", .start_reason = "power", .card_slot = true, .update_slots = true, .button = true, .random = m_random, .uptime = m_uptime, .load = m_load, .save = m_save, .erase_all = m_erase, .card = m_card, .card_space = m_space, .memory = m_memory, .update_begin = m_begin, .update_write = m_write, .update_end = m_end, .update_cancel = m_cancel, .update_start = m_yes, .check = m_check };

static bool parses(const char *t) { lr_token k[64]; lr_json j; return lr_json_parse(&j, t, strlen(t), k, 64); }
static void test_json(void) {
    CHECK("json: ordinary", parses("{\"a\":[1,-2.5e3,true,false,null,\"x\\n\\u00f1\"]}"));
    static const char *const bad[] = { "", "{", "{\"a\":1,}", "[1,]", "{\"a\" 1}", "{'a':1}", "01", "1.", "-", "\"\\x\"", "\"\\u12\"", "\"\\ud800\"", "\"\\udc00\"", "\"\\u0000\"", "tru", "nullx", "[1] 2", "{\"a\":1,\"a\":2}", "\"\n\"", "\"\xff\"", "\"\xc0\x80\"", "\"\xed\xa0\x80\"", "\"\xf5\x80\x80\x80\"", "[[[[[[[[[1]]]]]]]]]", "{\"\\u0061\":1}" };
    for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) CHECK(bad[i], !parses(bad[i]));
    lr_token k[16]; lr_json j; char out[32]; const char *t = "{\"n\":\"a\\u00e9\\ud83d\\ude00\\\"\",\"i\":-12,\"f\":1.5}";
    CHECK("json: parse", lr_json_parse(&j, t, strlen(t), k, 16));
    CHECK("json: letters outside of ASCII", lr_json_string(&j, lr_json_get(&j, 0, "n"), out, sizeof out) == 8 && !strcmp(out, "a\xc3\xa9\xf0\x9f\x98\x80\""));
    CHECK("json: too small a place gives nothing", lr_json_string(&j, lr_json_get(&j, 0, "n"), out, 8) == -1 && !out[0]);
    int64_t v; CHECK("json: whole number", lr_json_integer(&j, lr_json_get(&j, 0, "i"), &v) && v == -12); CHECK("json: 1.5 isn't whole", !lr_json_integer(&j, lr_json_get(&j, 0, "f"), &v));
    CHECK("json: too few tokens fail cleanly", !lr_json_parse(&j, t, strlen(t), k, 4));
    lr_buf b; lr_buf_init(&b, 100); lr_put_text(&b, "a\"\\\n\x01\x7f<"); CHECK("json: writing", b.data && !strcmp(b.data, "\"a\\\"\\\\\\n\\u0001\\u007f<\"")); lr_buf_free(&b);
    lr_buf_init(&b, 10); lr_put(&b, "12345678901"); CHECK("text: the limit holds", b.failed && !b.len); lr_buf_free(&b);
}
static void test_names(void) {
    static const char *const order[] = { "0.1.0-alpha.1", "0.1.0-alpha.2", "0.1.0-alpha.10", "0.1.0-alpha.beta", "0.1.0-beta", "0.1.0", "0.1.1", "0.2.0", "0.10.0", "1.0.0" };
    bool ok = true; for (int i = 0; i < 10; i++) for (int k = 0; k < 10; k++) { int c = lr_version_compare(order[i], order[k]); ok &= i < k ? c < 0 : i > k ? c > 0 : c == 0; } CHECK("versions: order", ok);
    CHECK("versions: form", lr_version_ok("1.2.3") && lr_version_ok("1.2.3-rc.1") && !lr_version_ok("1.2") && !lr_version_ok("1.2.3-") && !lr_version_ok("v1.2.3") && !lr_version_ok("1.2.3 ") && !lr_version_ok("123456.0.0"));
    static const char *const bad[] = { "", "/a", "a/", "a//b", "../a", "a/../b", "a/.b", ".a", "a\\b", "a b", "a%2e", "a:b", "a\xc3\xb1" }; for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) CHECK("path refused", !lr_file_path_ok(bad[i]));
    CHECK("path: ordinary", lr_file_path_ok("maps/town_1-b.v2.svg")); char longest[99]; memset(longest, 'a', 97); longest[97] = 0; CHECK("path: 97 letters are too many", !lr_file_path_ok(longest)); longest[96] = 0; CHECK("path: 96 are fine", lr_file_path_ok(longest));
    CHECK("package names", lr_package_id_ok("a-1") && !lr_package_id_ok("-a") && !lr_package_id_ok("A") && !lr_package_id_ok("a.b") && !lr_package_id_ok(""));
}
static void test_crypto(void) {
    uint8_t out[32]; char hex[65];
    lr_sha_of("abc", 3, out); lr_hex(hex, out, 32); CHECK("SHA-256, FIPS 180 example", !strcmp(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
    CHECK("PBKDF2", lr_slow_hash(&P, "password", (const uint8_t *)"salt", 4, 4096, out)); lr_hex(hex, out, 32); CHECK("PBKDF2-HMAC-SHA256, 4096 rounds, published result", !strcmp(hex, "c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a"));
    lr_slow_hash(&P, "password", (const uint8_t *)"salt", 4, 1, out); lr_hex(hex, out, 32); CHECK("PBKDF2, 1 round, published result", !strcmp(hex, "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b"));
    uint8_t key[32] = { 0 }, nonce[12] = { 0 }, zero[16] = { 0 }, sealed[32], open[17]; lr_seal(key, nonce, zero, 16, sealed); lr_hex(hex, sealed, 32); CHECK("AES-256-GCM, published test case 14", !strcmp(hex, "cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919"));
    CHECK("GCM: opens", lr_unseal(key, nonce, sealed, 32, open) && !memcmp(open, zero, 16)); sealed[3] ^= 1; CHECK("GCM: one changed bit is noticed", !lr_unseal(key, nonce, sealed, 32, open)); CHECK("GCM: too short", !lr_unseal(key, nonce, sealed, 15, open));
    int count[32] = { 0 }; char many[32001]; lr_random_letters(&P, "abcdefghjkmnpqrstuvwxyz23456789", many, 32000); for (int i = 0; i < 32000; i++) count[strchr("abcdefghjkmnpqrstuvwxyz23456789", many[i]) - "abcdefghjkmnpqrstuvwxyz23456789"]++; bool even = true; for (int i = 0; i < 31; i++) even &= count[i] > 850 && count[i] < 1220; CHECK("random letters are spread evenly", even);
    CHECK("CRC-32 check value", lr_crc32("123456789", 9) == 0xCBF43926u);
}
static lr_press press(lr_button *b, uint32_t *t, uint32_t hold) { lr_press got = LR_PRESS_NONE, x; for (uint32_t n = 0; n < hold; n += 10, *t += 10) if ((x = lr_button_step(b, true, *t)) != LR_PRESS_NONE) got = x; for (uint32_t n = 0; n < 60; n += 10, *t += 10) if ((x = lr_button_step(b, false, *t)) != LR_PRESS_NONE) got = x; return got; }
static lr_press rest(lr_button *b, uint32_t *t) { lr_press got = LR_PRESS_NONE, x; for (uint32_t n = 0; n < 600; n += 10, *t += 10) if ((x = lr_button_step(b, false, *t)) != LR_PRESS_NONE) got = x; return got; }
static void test_button(void) {
    lr_button b = { 0 }; uint32_t t = 4294966000u;                  /* the clock turns over during the test */
    rest(&b, &t); CHECK("button: single comes after the pause", press(&b, &t, 100) == LR_PRESS_NONE && rest(&b, &t) == LR_PRESS_SINGLE);
    press(&b, &t, 100); CHECK("button: double, and no single after it", press(&b, &t, 100) == LR_PRESS_DOUBLE && rest(&b, &t) == LR_PRESS_NONE);
    static const struct { uint32_t hold; lr_press want; } holds[] = { { 1000, LR_PRESS_NONE }, { 2300, LR_PRESS_NONE }, { 3000, LR_PRESS_EXTEND }, { 4300, LR_PRESS_EXTEND }, { 5000, LR_PRESS_CONSERVE }, { 7800, LR_PRESS_CONSERVE }, { 9000, LR_PRESS_NONE }, { 10100, LR_PRESS_OWNER }, { 30000, LR_PRESS_OWNER } };
    for (size_t i = 0; i < sizeof holds / sizeof *holds; i++) { CHECK("button: long press", press(&b, &t, holds[i].hold) == holds[i].want); CHECK("button: nothing extra after a long press", rest(&b, &t) == LR_PRESS_NONE); }
    CHECK("button: 20 ms are a bounce", press(&b, &t, 20) == LR_PRESS_NONE && rest(&b, &t) == LR_PRESS_NONE);
}
static void test_power(void) {
    lr_config c; lr_power_state s; lr_config_fresh(&P, &c); lr_power_begin(&s, false); uint32_t clock_now = 0;
#define WISH(mode_, owner, at) (c.power.mode = mode_, lr_power_decide(&s, &c, owner, at, clock_now))
    CHECK("power: without an owner always the owner network", WISH(LR_MODE_STORAGE, false, 99999).run == LR_RUN_OWNER && !WISH(LR_MODE_STORAGE, false, 99999).sleep); c.provisioned = 1;
    CHECK("power: emergency never ends", WISH(LR_MODE_EMERGENCY, false, 4000000).run == LR_RUN_GUEST && !WISH(LR_MODE_EMERGENCY, false, 4000000).sleep);
    CHECK("power: conservation, first 15 minutes on", WISH(LR_MODE_CONSERVATION, false, 899).run == LR_RUN_GUEST); lr_power_wish w = WISH(LR_MODE_CONSERVATION, false, 900); CHECK("power: then 45 minutes of sleep", w.run == LR_RUN_NOTHING && w.sleep && w.wake_in == 2700);
    for (int m = LR_MODE_DOCKED; m <= LR_MODE_STANDBY; m++) CHECK("power: standby is quiet but awake", WISH((uint8_t)m, false, 5000).run == LR_RUN_NOTHING && !WISH((uint8_t)m, false, 5000).sleep);
    static const uint8_t deep[] = { LR_MODE_STORAGE, LR_MODE_CRITICAL, LR_MODE_TRAVEL };
    for (int i = 0; i < 3; i++) { lr_power_begin(&s, false); CHECK("power: a minute for the cable first", !WISH(deep[i], false, 59).sleep && WISH(deep[i], false, 60).sleep && !WISH(deep[i], false, 60).wake_in); lr_power_begin(&s, true); CHECK("power: the button gives 30 minutes", WISH(deep[i], false, 1799).run == LR_RUN_GUEST && WISH(deep[i], false, 1800).sleep); lr_power_extend(&s, 1700, LR_EXTEND_SECONDS); CHECK("power: extended by an hour", WISH(deep[i], false, 5299).run == LR_RUN_GUEST && WISH(deep[i], false, 5300).sleep); }
    CHECK("power: the owner network wins", WISH(LR_MODE_STORAGE, true, 99999).run == LR_RUN_OWNER); CHECK("power: last reserve shows only essentials", WISH(LR_MODE_CRITICAL, false, 1).essentials_only && !WISH(LR_MODE_TRAVEL, false, 1).essentials_only);
    CHECK("power: balanced stays on, with less radio power", WISH(LR_MODE_BALANCED, false, 4000000).run == LR_RUN_GUEST && WISH(LR_MODE_BALANCED, false, 1).quiet && !WISH(LR_MODE_EMERGENCY, false, 1).quiet);
    lr_power_begin(&s, false); c.hours.start = 1320; c.hours.minutes = 240;                      /* 22:00 to 02:00 */
    CHECK("power: without the time, daily hours stay on", WISH(LR_MODE_SCHEDULED, false, 99999).run == LR_RUN_GUEST);
    const uint32_t day = 20000u * 86400u;
    static const struct { uint32_t at, wake; } off[] = { { 2 * 3600, 20 * 3600 }, { 12 * 3600, 10 * 3600 }, { 22 * 3600 - 1, 1 } };
    static const uint32_t on[] = { 22 * 3600, 86399, 0, 2 * 3600 - 1 };
    for (int i = 0; i < 4; i++) { clock_now = day + on[i]; CHECK("power: on during the daily hours, also over midnight", WISH(LR_MODE_SCHEDULED, false, 99999).run == LR_RUN_GUEST && !WISH(LR_MODE_SCHEDULED, false, 99999).sleep); }
    for (int i = 0; i < 3; i++) { clock_now = day + off[i].at; w = WISH(LR_MODE_SCHEDULED, false, 99999); CHECK("power: asleep between them, until they begin", w.run == LR_RUN_NOTHING && w.sleep && w.wake_in == off[i].wake); CHECK("power: a minute for the cable first", !WISH(LR_MODE_SCHEDULED, false, 59).sleep); }
    clock_now = day + 12 * 3600; c.hours.maintenance = 13 * 60; CHECK("power: wakes for the owner's time if that is sooner", WISH(LR_MODE_SCHEDULED, false, 99999).wake_in == 3600 && WISH(LR_MODE_STORAGE, false, 99999).wake_in == 3600); CHECK("power: but a short nap stays short", WISH(LR_MODE_CONSERVATION, false, 99999).wake_in == 2700);
    CHECK("owner's time: not before, ten minutes, not after", !lr_power_maintenance(&c, day + 13 * 3600 - 1) && lr_power_maintenance(&c, day + 13 * 3600) && lr_power_maintenance(&c, day + 13 * 3600 + 599) && !lr_power_maintenance(&c, day + 13 * 3600 + 600) && !lr_power_maintenance(&c, 0));
    c.hours.maintenance = LR_NEVER; CHECK("owner's time: never", !lr_power_maintenance(&c, day)); clock_now = day; CHECK("power: storage without it sleeps until the button", !WISH(LR_MODE_STORAGE, false, 99999).wake_in);
}
static void test_dns(void) {
    static const uint8_t ip[4] = { LR_ADDRESS_BYTES }; uint8_t q[600] = { 0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 8, 'l', 'i', 'f', 'e', 'r', 'a', 'f', 't', 0, 0, 1, 0, 1 }, o[600];
    size_t n = lr_dns_answer(q, 26, ip, o, sizeof o); CHECK("DNS: answers with the Mini's address", n == 42 && o[0] == 0x12 && (o[2] & 0x80) && o[7] == 1 && !memcmp(o + 38, ip, 4)); q[23] = 28; n = lr_dns_answer(q, 26, ip, o, sizeof o); CHECK("DNS: no made-up IPv6 address", n == 26 && o[7] == 0 && !(o[3] & 15)); q[23] = 1;
    q[2] |= 0x80; CHECK("DNS: answers are ignored", !lr_dns_answer(q, 26, ip, o, sizeof o)); q[2] = 1; q[5] = 2; CHECK("DNS: two questions", !lr_dns_answer(q, 26, ip, o, sizeof o)); q[5] = 1; q[12] = 0xC0; CHECK("DNS: a pointer in the question", !lr_dns_answer(q, 26, ip, o, sizeof o)); q[12] = 8; for (size_t i = 0; i < 26; i++) CHECK("DNS: cut off", !lr_dns_answer(q, i, ip, o, sizeof o)); CHECK("DNS: no room", !lr_dns_answer(q, 26, ip, o, 41));
}
static void test_guests(void) {
    lr_guests g = { 0 }; uint8_t a[6] = { 1 }, b[6] = { 2 }, m[6]; lr_guests_join(&g, a, 0); lr_guests_join(&g, b, 100); CHECK("guests: two are here", lr_guests_here(&g) == 2); CHECK("guests: nobody is over early", !lr_guests_over(&g, 7199, 7200, 8, m)); CHECK("guests: the first is over after two hours", lr_guests_over(&g, 7200, 7200, 8, m) && m[0] == 1 && lr_guests_here(&g) == 1); CHECK("guests: with room, straight back in", lr_guests_join(&g, a, 7201) == LR_LET_IN);
    CHECK("guests: when full, ten minutes of pause", lr_guests_over(&g, 7300, 7200, 2, m) && m[0] == 2 && lr_guests_join(&g, b, 7301) == LR_SEND_AWAY && lr_guests_join(&g, b, 7899) == LR_SEND_AWAY && lr_guests_join(&g, b, 7900) == LR_LET_IN); CHECK("guests: no limit", !lr_guests_over(&g, 999999, 0, 2, m)); lr_guests_leave(&g, a); CHECK("guests: leaving", lr_guests_here(&g) == 1); for (int i = 0; i < 200; i++) { uint8_t x[6] = { 9, (uint8_t)i }; CHECK("guests: a full list never refuses", lr_guests_join(&g, x, 8000) == LR_LET_IN); }
}
static lr_app A;
static int ask(lr_net net, const char *method, const char *path, const char *body, lr_answer *o) { lr_request q = { net, method, path, body ? strlen(body) : 0, "liferaft", NULL, NULL, "application/json", "1", NULL, NULL, NULL, 0 }; lr_plan p = lr_app_begin(&A, &q, o); if (p == LR_WANTS_BODY) lr_app_body(&A, body, strlen(body), o); return o->status; }
#define SETUP_BODY "{\"schema\":\"liferaft.setup-request/1\",\"passphrase\":\"synthetic canary phrase\",\"hotspot\":{\"ssid\":\"Example\",\"access\":\"password\",\"password\":\"12345678\",\"session_minutes\":60,\"max_guests\":3},\"region\":{\"country\":null,\"emergency_number\":null},\"power_mode\":\"EMERGENCY\",\"client_time\":1798156800}"
static void test_without_button(void) {
    lr_answer o; m_erase(NULL); now = 0; P.button = false; lr_app_open(&A, &P, NULL); CHECK("no button: a new Mini shows the owner network anyway", lr_app_power(&A).run == LR_RUN_OWNER); ask(LR_NET_OWNER, "POST", "/api/v1/setup/commit", SETUP_BODY, &o); lr_answer_free(&o);
    lr_config wish = A.store.config; wish.power.mode = LR_MODE_TRAVEL; lr_store_config(&A.store, &wish);
    lr_app_close(&A); now = 1; lr_app_open(&A, &P, NULL); CHECK("no button: plugging in gives guests 30 minutes", lr_app_power(&A).run == LR_RUN_GUEST); now = 1799; lr_app_background(&A); CHECK("no button: until the end", lr_app_power(&A).run == LR_RUN_GUEST); now = 1800; CHECK("no button: then it sleeps until it is plugged in again", lr_app_power(&A).sleep && !lr_app_power(&A).wake_in);
    for (int round = 0; round < 2; round++) for (int i = 1; i <= 3; i++) { lr_app_close(&A); now = 1; lr_app_open(&A, &P, NULL); now = 9; lr_app_background(&A); CHECK("no button: the third quick start opens the owner network, and counting begins again", (lr_app_power(&A).run == LR_RUN_OWNER) == (i == 3)); }
    for (int i = 0; i < 6; i++) { lr_app_close(&A); now = 1; lr_app_open(&A, &P, NULL); now = 10; lr_app_background(&A); CHECK("no button: slow starts never open it", lr_app_power(&A).run == LR_RUN_GUEST); }
    P.start_reason = "brownout"; for (int i = 0; i < 4; i++) { lr_app_close(&A); now = 1; lr_app_open(&A, &P, NULL); CHECK("no button: a weak battery never opens it", lr_app_power(&A).run != LR_RUN_OWNER); } P.start_reason = "power";
    P.button = true; for (int i = 0; i < 4; i++) { lr_app_close(&A); now = 1; lr_app_open(&A, &P, NULL); CHECK("with a button: quick starts mean nothing", lr_app_power(&A).run == LR_RUN_NOTHING); } lr_app_close(&A);
}
static void test_hours(void) {
    lr_answer o; m_erase(NULL); now = 0; lr_app_open(&A, &P, NULL); ask(LR_NET_OWNER, "POST", "/api/v1/setup/commit", SETUP_BODY, &o); lr_answer_free(&o); lr_app_close_owner_network(&A);
    lr_config wish = A.store.config; wish.power.mode = LR_MODE_SCHEDULED; wish.hours.start = 60; wish.hours.minutes = 30; CHECK("hours: stored", lr_store_config(&A.store, &wish) && A.store.config.power.mode == LR_MODE_SCHEDULED);
    char label[5]; strcpy(label, A.store.config.label); lr_app_close(&A); lr_app_open(&A, &P, NULL); CHECK("hours: still there after a restart", A.store.config.power.mode == LR_MODE_SCHEDULED && A.store.config.hours.start == 60 && A.store.config.hours.minutes == 30 && !strcmp(label, A.store.config.label));
    int at = m_find("config"); CHECK("hours: an older version finds settings of its own size, and always on", at >= 0 && kv[at].len == 12 + 320 && ((lr_config *)(void *)(kv[at].data + 12))->power.mode == LR_MODE_EMERGENCY);
    wish = A.store.config; wish.power.mode = LR_MODE_STORAGE; lr_store_config(&A.store, &wish); lr_app_close(&A); lr_app_open(&A, &P, NULL); CHECK("hours: another mode replaces them", A.store.config.power.mode == LR_MODE_STORAGE && A.store.config.hours.start == 60);
    lr_app_close(&A); m_save(NULL, "hours", NULL, 0); lr_app_open(&A, &P, NULL); CHECK("hours: settings from an older version are kept", A.store.config.provisioned && !strcmp(label, A.store.config.label) && A.store.config.hours.maintenance == LR_NEVER);
    lr_app_close(&A); m_save(NULL, "hours", "damaged", 7); lr_app_open(&A, &P, NULL); CHECK("hours: a damaged record costs only the hours", A.store.config.provisioned && !strcmp(label, A.store.config.label));
    wish = A.store.config; wish.power.mode = LR_MODE_EMERGENCY; wish.hours.maintenance = 60; lr_store_config(&A.store, &wish); lr_app_close_owner_network(&A);
    A.time_quality = 2; now = 5000; A.time_base = (int64_t)20000 * 86400 + 3599 - now; CHECK("owner's time: guests until then", lr_app_power(&A).run == LR_RUN_GUEST); now++; CHECK("owner's time: the owner network opens by itself", lr_app_power(&A).run == LR_RUN_OWNER);
    lr_app_close_owner_network(&A); now += 5; CHECK("owner's time: once closed, it stays closed", lr_app_power(&A).run == LR_RUN_GUEST); now += 40000; lr_app_power(&A); now += 86400 - 40005; CHECK("owner's time: again the next day", lr_app_power(&A).run == LR_RUN_OWNER); lr_app_close(&A);
}
static void test_store(void) {
    lr_answer o; m_erase(NULL); now = 10; CHECK("store: starts empty", lr_app_open(&A, &P, NULL)); char label[5]; strcpy(label, A.store.config.label); lr_app_close(&A); lr_app_open(&A, &P, NULL); CHECK("store: the identity stays", !strcmp(label, A.store.config.label));
    memory_broken = true; CHECK("store: broken memory is never a success", ask(LR_NET_OWNER, "POST", "/api/v1/setup/commit", SETUP_BODY, &o) == 503 && !A.store.config.provisioned); lr_answer_free(&o); memory_broken = false; CHECK("store: then it works", ask(LR_NET_OWNER, "POST", "/api/v1/setup/commit", SETUP_BODY, &o) == 200); lr_answer_free(&o);
    lr_store before = A.store; memory_broken = true; lr_config wish = A.store.config; strcpy(wish.hotspot.ssid, "Other"); CHECK("store: a failed change changes nothing", !lr_store_config(&A.store, &wish) && !memcmp(&before.config, &A.store.config, sizeof wish)); memory_broken = false;
    uint32_t wait; for (int i = 0; i < 3; i++) lr_auth_passphrase(&A.auth, "wrong", &wait); CHECK("sign-in: wait after three", wait == 5); lr_app_close(&A); now = 1; lr_app_open(&A, &P, NULL); CHECK("sign-in: the wait survives a restart", lr_auth_passphrase(&A.auth, "synthetic canary phrase", &wait) == LR_AUTH_WAIT); now = 7; CHECK("sign-in: afterwards the right one works", lr_auth_passphrase(&A.auth, "synthetic canary phrase", &wait) == LR_AUTH_OK);
    for (int i = 0; i < 20; i++) { now += 1000; lr_auth_passphrase(&A.auth, "wrong", &wait); } CHECK("sign-in: never longer than five minutes", wait == 300); now += 301; lr_auth_passphrase(&A.auth, "synthetic canary phrase", &wait);
    char id[65], cookie[80]; lr_session_new(&A.auth, id); snprintf(cookie, sizeof cookie, "x=1; lr_owner=%s", id); now += 900; CHECK("session: 15 minutes are fine", lr_session_find(&A.auth, cookie)); now += 901; CHECK("session: longer is over", !lr_session_find(&A.auth, cookie)); lr_session_new(&A.auth, id); snprintf(cookie, sizeof cookie, "lr_owner=%s", id); bool alive = true; for (int i = 0; i < 28 && alive; i++) { now += 500; alive = lr_session_find(&A.auth, cookie) != NULL; } CHECK("session: four hours at most, however busy", alive); now += 500; CHECK("session: then it ends", !lr_session_find(&A.auth, cookie));
    lr_app_open_owner_network(&A); now += 899; CHECK("owner network: open for 15 minutes", lr_app_power(&A).run == LR_RUN_OWNER); now += 1; CHECK("owner network: then guests again", lr_app_power(&A).run == LR_RUN_GUEST);
    lr_app_close(&A); int at = m_find("config"); for (size_t i = 0; i < kv[at].len; i += 3) { kv[at].data[i] ^= 0x20; lr_app_open(&A, &P, NULL); CHECK("store: one changed bit counts as no settings, never as wrong ones", !A.store.config.provisioned); lr_app_close(&A); at = m_find("config"); if (i > 60) break; }
    lr_app_open(&A, &P, NULL); lr_app_close(&A); m_save(NULL, "@deployment", "{\"schema\":\"liferaft.deployment/1\",\"mode\":\"GIFT\",\"max_guests\":4,\"power_mode\":\"TRAVEL\"}", 85); m_save(NULL, "config", NULL, 0); lr_app_open(&A, &P, NULL); CHECK("deployment: used for the suggestions", !strcmp(A.deployment, "GIFT") && A.store.config.hotspot.max_guests == 4 && A.store.config.power.mode == LR_MODE_TRAVEL); lr_app_close(&A);
    m_erase(NULL); m_save(NULL, "@deployment", "{\"schema\":\"liferaft.deployment/1\",\"mode\":\"GIFT\",\"password\":\"x\"}", 63); lr_app_open(&A, &P, NULL); CHECK("deployment: with unknown parts it is ignored", !strcmp(A.deployment, "STANDALONE")); lr_app_close(&A);
}
static void test_update(void) {
    m_erase(NULL); lr_app_open(&A, &P, NULL); uint8_t h[LR_UPDATE_HEAD + 100] = { 0xE9 }; uint32_t m = LR_BOARD_MAGIC; memcpy(h + 32, "\x32\x54\xCD\xAB", 4); strcpy((char *)h + 48, "0.2.0"); strcpy((char *)h + 80, LR_PROJECT); memcpy(h + 288, &m, 4); strcpy((char *)h + 292, LR_BOARD_ID); lr_update_facts f; CHECK("update: facts", lr_update_read(h, sizeof h, &f) && !strcmp(f.version, "0.2.0") && !strcmp(f.board, LR_BOARD_ID)); CHECK("update: too short", !lr_update_read(h, 343, &f)); memset(h + 48, 'x', 32); CHECK("update: a version without an end", !lr_update_read(h, sizeof h, &f)); memset(h + 48, 0, 32); strcpy((char *)h + 48, "0.2.0");
    static const struct { lr_update_result r; int status; } ends[] = { { LR_UPDATE_BAD_SIGNATURE, 400 }, { LR_UPDATE_DAMAGED, 400 }, { LR_UPDATE_STORAGE, 503 }, { LR_UPDATE_OK, 200 } };
    for (int i = 0; i < 4; i++) for (size_t piece = 1; piece < 500; piece += 171) { end_result = ends[i].r; memset(&A.update, 0, sizeof A.update); A.update.state = LR_UP_RECEIVING; A.update.total = sizeof h; for (size_t at = 0; at < sizeof h; at += piece) lr_app_update_data(&A, h + at, sizeof h - at < piece ? sizeof h - at : piece); lr_answer o = { 0 }; lr_app_update_end(&A, true, &o); CHECK("update: result of the signature check", o.status == ends[i].status && (A.update.state == LR_UP_READY) == (ends[i].status == 200)); lr_answer_free(&o); }
    A.update.state = LR_UP_RECEIVING; A.update.got = 0; A.update.total = 1000; lr_app_update_data(&A, h, sizeof h); lr_answer o = { 0 }; lr_app_update_end(&A, false, &o); CHECK("update: a broken upload is refused", o.status == 400 && A.update.state == LR_UP_NONE); lr_answer_free(&o); strcpy((char *)h + 292, "other-board"); A.update.state = LR_UP_RECEIVING; A.update.total = sizeof h; CHECK("update: another board stops at once", !lr_app_update_data(&A, h, sizeof h)); lr_app_update_end(&A, true, &o); CHECK("update: and says so", o.status == 400 && strstr(o.body.data, "wrong_board")); lr_answer_free(&o); lr_app_close(&A);
}
/* ---- The message board ---- */
#define POST_TEXT(text) "{\"schema\":\"liferaft.message-post/1\",\"name\":\"Amber Otter\",\"text\":\"" text "\",\"category\":\"general\",\"reply_to\":null}"
static int say(uint32_t phone, const char *body, const char *origin, lr_answer *o) {
    lr_request q = { LR_NET_GUEST, "POST", "/api/v1/public/messages", strlen(body), "liferaft", origin, NULL, "application/json", "1", NULL, NULL, NULL, phone };
    if (lr_app_begin(&A, &q, o) == LR_WANTS_BODY) lr_app_body(&A, body, strlen(body), o);
    return o->status;
}
static int owner(const char *method, const char *path, const char *body, lr_answer *o) {
    char id[65], cookie[80], token[65];
    strcpy(token, lr_session_new(&A.auth, id)->token); snprintf(cookie, sizeof cookie, "lr_owner=%s", id);
    lr_request q = { LR_NET_OWNER, method, path, body ? strlen(body) : 0, "liferaft", NULL, cookie, "application/json", "1", token, NULL, NULL, 0 };
    A.store.config.provisioned = 1;
    if (lr_app_begin(&A, &q, o) == LR_WANTS_BODY) lr_app_body(&A, body, strlen(body), o);
    lr_session_end(&A.auth, NULL);
    return o->status;
}
static bool has(const lr_answer *o, const char *text) { return o->body.data && strstr(o->body.data, text); }
static uint32_t number_in(const lr_answer *o) { const char *at = o->body.data ? strstr(o->body.data, "\"id\":\"m-") : NULL; return at ? (uint32_t)strtoul(at + 8, NULL, 10) : 0; }
static void test_messages(void) {
    lr_answer o; m_erase(NULL); now = 100; lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("board: closed until the owner opens it", say(1, POST_TEXT("hello"), NULL, &o) == 409); lr_answer_free(&o);
    CHECK("board: closed shows nothing", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 409); lr_answer_free(&o);
    CHECK("board: the catalog says so", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && has(&o, "\"board\":{\"mode\":\"off\"}")); lr_answer_free(&o);
    CHECK("board: the owner opens it", owner("PUT", "/api/v1/admin/board", "{\"mode\":\"on\",\"approve\":false,\"hours\":48,\"letters\":280}", &o) == 200 && has(&o, "\"board\":{\"mode\":\"on\"")); lr_answer_free(&o);
    CHECK("board: hours out of range are refused", owner("PUT", "/api/v1/admin/board", "{\"mode\":\"on\",\"approve\":false,\"hours\":0,\"letters\":280}", &o) == 400 && has(&o, "hours")); lr_answer_free(&o);
    CHECK("board: another site can't post", say(1, POST_TEXT("hi"), "http://evil.example", &o) == 403); lr_answer_free(&o);
    CHECK("board: a guest posts", say(1, POST_TEXT("first message"), NULL, &o) == 200 && has(&o, "\"state\":\"visible\"")); uint32_t first = number_in(&o); lr_answer_free(&o);
    char reply[200]; snprintf(reply, sizeof reply, "{\"schema\":\"liferaft.message-post/1\",\"name\":\"Blue Heron\",\"text\":\"a reply\",\"category\":\"help\",\"reply_to\":\"m-%lu\"}", (unsigned long)first);
    CHECK("board: a reply", say(2, reply, NULL, &o) == 200); uint32_t second = number_in(&o); lr_answer_free(&o);
    char want[64]; snprintf(want, sizeof want, "\"reply_to\":\"m-%lu\"", (unsigned long)first);
    CHECK("board: the list", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 200 && has(&o, "first message") && has(&o, "Amber Otter") && has(&o, want) && has(&o, "\"older\":null") && !has(&o, "sender") && !has(&o, "reports")); lr_answer_free(&o);
    static const char *const bad[] = {
        "{\"schema\":\"liferaft.message-post/1\",\"name\":\"a\\u0007b\",\"text\":\"x\",\"category\":\"general\",\"reply_to\":null}",
        "{\"schema\":\"liferaft.message-post/1\",\"name\":\"a\",\"text\":\"    \",\"category\":\"general\",\"reply_to\":null}",
        "{\"schema\":\"liferaft.message-post/1\",\"name\":\"a\",\"text\":\"1\\n2\\n3\\n4\\n5\\n6\\n7\\n8\\n9\\n10\\n11\\n12\\n13\\n14\",\"category\":\"general\",\"reply_to\":null}",
        "{\"schema\":\"liferaft.message-post/1\",\"name\":\"a\",\"text\":\"x\",\"category\":\"admin\",\"reply_to\":null}",
        "{\"schema\":\"liferaft.message-post/1\",\"name\":\"a\",\"text\":\"x\",\"category\":\"general\",\"reply_to\":\"m-x\"}",
        "{\"schema\":\"liferaft.message-post/1\",\"name\":\"a\",\"text\":\"x\",\"category\":\"general\",\"reply_to\":null,\"state\":\"visible\"}" };
    for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) { CHECK("board: bad input is refused", say(3, bad[i], NULL, &o) == 400); lr_answer_free(&o); }
    char many[400 + 200]; char letters[282]; memset(letters, 'a', 281); letters[281] = 0; snprintf(many, sizeof many, "{\"schema\":\"liferaft.message-post/1\",\"name\":\"a\",\"text\":\"%s\",\"category\":\"general\",\"reply_to\":null}", letters);
    CHECK("board: longer than the owner allows", say(3, many, NULL, &o) == 400); lr_answer_free(&o);
    for (int i = 0; i < 4; i++) { CHECK("board: four in a row", say(4, POST_TEXT("quick"), NULL, &o) == 200); lr_answer_free(&o); }
    CHECK("board: then wait", say(4, POST_TEXT("quick"), NULL, &o) == 429 && o.allow_retry[0]); lr_answer_free(&o);
    now += 30; CHECK("board: and then again", say(4, POST_TEXT("later"), NULL, &o) == 200); lr_answer_free(&o);
    int taken = 0; for (uint32_t phone = 100; phone < 140; phone++) { taken += say(phone, POST_TEXT("flood"), NULL, &o) == 200; lr_answer_free(&o); }
    CHECK("board: many phones can't flood either", taken <= 20 && taken >= 10);
    CHECK("board: ten in an answer", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 200 && !has(&o, "\"older\":null")); lr_answer_free(&o);

    lr_app_close(&A); lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("board: kept over a restart", lr_messages_find(&A.board, first) >= 0 && lr_messages_find(&A.board, second) >= 0 && A.board.rules.mode == LR_BOARD_OPEN);
    int at = lr_messages_find(&A.board, second); char key[8]; snprintf(key, sizeof key, "msg%02d", at); int k = m_find(key); kv[k].data[kv[k].len - 1] ^= 1;
    lr_app_close(&A); lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("board: a damaged record costs one message", lr_messages_find(&A.board, second) < 0 && lr_messages_find(&A.board, first) >= 0);
    CHECK("board: a phone that posted before the restart is unknown", owner("POST", "/api/v1/admin/stop-sender/m-999999999", NULL, &o) == 404); lr_answer_free(&o);
    char path[64]; snprintf(path, sizeof path, "/api/v1/admin/stop-sender/m-%lu", (unsigned long)first);
    CHECK("board: nor can it be stopped", owner("POST", path, NULL, &o) == 409); lr_answer_free(&o);

    CHECK("board: empty it", owner("DELETE", "/api/v1/admin/messages", NULL, &o) == 200 && has(&o, "\"messages\":[]")); lr_answer_free(&o);
    CHECK("board: ask first", owner("PUT", "/api/v1/admin/board", "{\"mode\":\"on\",\"approve\":true,\"hours\":48,\"letters\":280}", &o) == 200); lr_answer_free(&o);
    now += 600;
    CHECK("board: it waits", say(5, POST_TEXT("please approve"), NULL, &o) == 200 && has(&o, "\"state\":\"waiting\"")); uint32_t third = number_in(&o); lr_answer_free(&o);
    CHECK("board: guests don't see it", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 200 && !has(&o, "please approve")); lr_answer_free(&o);
    CHECK("board: the owner does", owner("GET", "/api/v1/admin/messages", NULL, &o) == 200 && has(&o, "please approve") && has(&o, "\"sender\":\"known\"")); lr_answer_free(&o);
    snprintf(path, sizeof path, "/api/v1/admin/messages/m-%lu", (unsigned long)third);
    CHECK("board: approved", owner("PUT", path, "{\"state\":\"visible\"}", &o) == 200); lr_answer_free(&o);
    CHECK("board: now guests see it", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 200 && has(&o, "please approve")); lr_answer_free(&o);
    snprintf(path, sizeof path, "/api/v1/public/reports/m-%lu", (unsigned long)third);
    lr_request report = { LR_NET_GUEST, "POST", path, 0, "liferaft", NULL, NULL, NULL, "1", NULL, NULL, NULL, 6 };
    lr_app_begin(&A, &report, &o); CHECK("board: a report", o.status == 200); lr_answer_free(&o); lr_app_begin(&A, &report, &o); CHECK("board: once per phone", o.status == 200 && lr_messages_reported(&A.board) == 1 && A.board.heads[lr_messages_find(&A.board, third)].reports == 1); lr_answer_free(&o);
    snprintf(path, sizeof path, "/api/v1/admin/stop-sender/m-%lu", (unsigned long)third);
    CHECK("board: the owner stops that phone", owner("POST", path, NULL, &o) == 200 && has(&o, "\"sender\":\"stopped\"")); lr_answer_free(&o);
    CHECK("board: it can't post", say(5, POST_TEXT("again"), NULL, &o) == 403); lr_answer_free(&o);
    snprintf(reply, sizeof reply, "{\"schema\":\"liferaft.message-post/1\",\"name\":\"Heron\",\"text\":\"under it\",\"category\":\"help\",\"reply_to\":\"m-%lu\"}", (unsigned long)third);
    CHECK("board: a reply waits too", say(7, reply, NULL, &o) == 200); uint32_t fourth = number_in(&o); lr_answer_free(&o);
    snprintf(path, sizeof path, "/api/v1/admin/messages/m-%lu", (unsigned long)fourth);
    CHECK("board: the reply approved", owner("PUT", path, "{\"state\":\"visible\"}", &o) == 200); lr_answer_free(&o);
    snprintf(path, sizeof path, "/api/v1/admin/messages/m-%lu", (unsigned long)third);
    CHECK("board: hidden", owner("PUT", path, "{\"state\":\"hidden\"}", &o) == 200); lr_answer_free(&o);
    CHECK("board: the replies go with it", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 200 && !has(&o, "under it") && !has(&o, "please approve")); lr_answer_free(&o);
    CHECK("board: removed with its replies", owner("DELETE", path, NULL, &o) == 200 && lr_messages_find(&A.board, third) < 0 && lr_messages_find(&A.board, fourth) < 0); lr_answer_free(&o);

    owner("PUT", "/api/v1/admin/board", "{\"mode\":\"on\",\"approve\":false,\"hours\":1,\"letters\":280}", &o); lr_answer_free(&o);
    now += 600; say(8, POST_TEXT("short lived"), NULL, &o); uint32_t fifth = number_in(&o); lr_answer_free(&o);
    now += 3601; CHECK("board: gone after its hours", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 200 && !has(&o, "short lived")); lr_answer_free(&o);
    for (int i = 0; i < 48 && lr_messages_find(&A.board, fifth) >= 0; i++) lr_app_background(&A);
    CHECK("board: and then removed", lr_messages_find(&A.board, fifth) < 0);
    A.time_quality = 0; now += 600; say(9, POST_TEXT("no clock"), NULL, &o); uint32_t sixth = number_in(&o); lr_answer_free(&o);
    CHECK("board: without a clock, no time", A.board.heads[lr_messages_find(&A.board, sixth)].posted == 0);
    A.time_quality = 2; A.time_base = 1900000000 - (int64_t)now; lr_app_background(&A);
    CHECK("board: its hours start when the clock is known", A.board.heads[lr_messages_find(&A.board, sixth)].posted == 1900000000);

    owner("PUT", "/api/v1/admin/board", "{\"mode\":\"on\",\"approve\":false,\"hours\":720,\"letters\":280}", &o); lr_answer_free(&o);
    uint32_t oldest = 0; for (int i = 0; i < 70; i++) { now += 30; say(200 + (uint32_t)i, POST_TEXT("fill"), NULL, &o); if (i == 1) oldest = number_in(&o); lr_answer_free(&o); }
    CHECK("board: never more than its places", lr_messages_count(&A.board, LR_MSG_VISIBLE) == LR_MESSAGES && lr_messages_find(&A.board, oldest) < 0);
    memory_broken = true; CHECK("board: broken memory is never a success", say(500, POST_TEXT("lost"), NULL, &o) == 503); lr_answer_free(&o); memory_broken = false;
    owner("PUT", "/api/v1/admin/board", "{\"mode\":\"read_only\",\"approve\":false,\"hours\":48,\"letters\":280}", &o); lr_answer_free(&o);
    CHECK("board: read only", say(501, POST_TEXT("no"), NULL, &o) == 409); lr_answer_free(&o);
    CHECK("board: still readable", ask(LR_NET_GUEST, "GET", "/api/v1/public/messages", NULL, &o) == 200); lr_answer_free(&o);
    char big[5000]; memset(big, 'x', sizeof big - 1); big[sizeof big - 1] = 0;
    CHECK("board: guests send little", say(502, big, NULL, &o) == 413); lr_answer_free(&o);
    lr_app_close(&A);
}
#define NOTICE(level, extra) "{\"level\":\"" level "\",\"title\":{\"en\":\"A title\"},\"message\":{\"en\":\"A message\"}," extra "\"expires\":null}"
#define HOME "{\"theme\":\"forest\",\"name\":\"Maple Hall\",\"welcome\":{\"en\":\"Water at the north door.\",\"es\":\"Agua en la puerta norte.\"},\"hidden\":[\"games\",\"calculators\"],\"featured\":[\"guide:cpr-adult\",\"package:no-such\"]}"
static int tell(uint32_t phone, const char *who, const char *status, const char *note, lr_answer *o) {
    char body[700];
    snprintf(body, sizeof body, "{\"schema\":\"liferaft.safety-post/1\",\"token\":\"%032x\",\"name\":\"%s\",\"status\":\"%s\",\"note\":\"%s\"}", (unsigned)phone, who, status, note);
    lr_request q = { LR_NET_GUEST, "POST", "/api/v1/public/safety", strlen(body), "liferaft", NULL, NULL, "application/json", "1", NULL, NULL, NULL, phone };
    if (lr_app_begin(&A, &q, o) == LR_WANTS_BODY) lr_app_body(&A, body, strlen(body), o);
    return o->status;
}
static void test_safety(void) {
    lr_answer o; m_erase(NULL); now = 100; lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("safety: on unless the owner says no", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && has(&o, "\"safety\":{\"on\":true}")); lr_answer_free(&o);
    CHECK("safety: a guest answers", tell(1, "Blue Heron", "help", "Fictional: at the back door", &o) == 200 && has(&o, "\"status\":\"help\"")); lr_answer_free(&o);
    CHECK("safety: again from the same phone", tell(1, "Blue Heron", "ok", "", &o) == 200 && lr_safety_count(&A.safety, LR_SAFE, 1800000000) == 1 && lr_safety_count(&A.safety, LR_NEEDS_HELP, 1800000000) == 0); lr_answer_free(&o);
    CHECK("safety: a second phone", tell(2, "Calm Fox", "help", "", &o) == 200); lr_answer_free(&o);
    CHECK("safety: guests can't read the answers", ask(LR_NET_GUEST, "GET", "/api/v1/admin/safety", NULL, &o) != 200); lr_answer_free(&o);
    lr_app_close(&A); lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("safety: the owner reads them after a restart, without the tokens", owner("GET", "/api/v1/admin/safety", NULL, &o) == 200 && has(&o, "Calm Fox") && has(&o, "Blue Heron") && !has(&o, "00000000000000000000000000000001")); lr_answer_free(&o);
    CHECK("safety: an answer with no name is refused", tell(3, "", "ok", "", &o) == 400); lr_answer_free(&o);
    CHECK("safety: an unknown status is refused", tell(3, "Grey Owl", "maybe", "", &o) == 400); lr_answer_free(&o);
    for (int i = 0; i < 4; i++) { CHECK("safety: four in a row", tell(4, "Red Deer", "ok", "", &o) == 200); lr_answer_free(&o); }
    CHECK("safety: then wait", tell(4, "Red Deer", "ok", "", &o) == 429 && o.allow_retry[0]); lr_answer_free(&o);
    CHECK("safety: one phone holds one place", lr_safety_count(&A.safety, LR_SAFE, 1800000000) == 2 && lr_safety_count(&A.safety, LR_NEEDS_HELP, 1800000000) == 1);
    for (uint32_t phone = 100; phone < 140; phone++) { now += 30; tell(phone, "Fill", "ok", "", &o); lr_answer_free(&o); }
    int places[LR_SAFETY];
    CHECK("safety: never more than its places", lr_safety_list(&A.safety, lr_app_time(&A), places) == LR_SAFETY);
    CHECK("safety: who needs help stays when it is full", lr_safety_count(&A.safety, LR_NEEDS_HELP, lr_app_time(&A)) == 1);
    memory_broken = true; CHECK("safety: broken memory is never a success", tell(500, "Lost", "ok", "", &o) == 503); lr_answer_free(&o); memory_broken = false;
    now += 7 * 86400 + 1; CHECK("safety: forgotten after its days", lr_safety_list(&A.safety, lr_app_time(&A), places) == 0);
    for (int i = 0; i < LR_SAFETY + 4; i++) lr_app_background(&A);
    CHECK("safety: and then removed", lr_safety_count(&A.safety, LR_SAFE, 0) == 0 && lr_safety_count(&A.safety, LR_NEEDS_HELP, 0) == 0);
    CHECK("safety: the owner turns it off", owner("PUT", "/api/v1/admin/safety", "{\"on\":false}", &o) == 200); lr_answer_free(&o);
    CHECK("safety: off takes nothing", tell(9, "Grey Owl", "ok", "", &o) == 409); lr_answer_free(&o);
    lr_app_close(&A); lr_app_open(&A, &P, NULL);
    CHECK("safety: off stays off after a restart", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && has(&o, "\"safety\":{\"on\":false}")); lr_answer_free(&o);
    lr_app_close(&A);
}

static void test_plan(void) {
    lr_answer o; m_erase(NULL); now = 100; lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("plan: guests can't read it", ask(LR_NET_GUEST, "GET", "/api/v1/admin/supplies", NULL, &o) != 200); lr_answer_free(&o);
    CHECK("plan: a supply, counted now", owner("POST", "/api/v1/admin/supplies", "{\"name\":\"Water\",\"unit\":\"gallons\",\"have\":125,\"use\":30}", &o) == 200 && has(&o, "\"have\":125") && has(&o, "1800000000")); lr_answer_free(&o);
    int places[LR_SUPPLIES]; CHECK("plan: one", lr_supply_list(&A.desk, places) == 1);
    uint32_t seq = A.desk.supplies[places[0]].seq;
    char path[64]; snprintf(path, sizeof path, "/api/v1/admin/supplies/u-%lu", (unsigned long)seq);
    CHECK("plan: changed, with the same number", owner("PUT", path, "{\"name\":\"Water\",\"unit\":\"gallons\",\"have\":115,\"use\":30}", &o) == 200 && lr_supply_find(&A.desk, seq) >= 0); lr_answer_free(&o);
    CHECK("plan: a note", owner("POST", "/api/v1/admin/notes", "{\"text\":\"Fictional: lights out\"}", &o) == 200 && has(&o, "lights out")); lr_answer_free(&o);
    lr_app_close(&A); lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("plan: supplies kept over a restart", owner("GET", "/api/v1/admin/supplies", NULL, &o) == 200 && has(&o, "\"have\":115") && lr_supply_find(&A.desk, seq) >= 0); lr_answer_free(&o);
    CHECK("plan: notes kept too", owner("GET", "/api/v1/admin/notes", NULL, &o) == 200 && has(&o, "lights out") && has(&o, "\"older\":null")); lr_answer_free(&o);
    int at = lr_supply_find(&A.desk, seq); char key[8]; snprintf(key, sizeof key, "su%02d", at); int k = m_find(key); kv[k].data[kv[k].len - 1] ^= 1;
    lr_app_close(&A); lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("plan: a damaged record costs one supply", lr_supply_list(&A.desk, places) == 0 && owner("GET", "/api/v1/admin/notes", NULL, &o) == 200 && has(&o, "lights out")); lr_answer_free(&o);
    for (int i = 0; i < LR_NOTES + 5; i++) { char body[80]; snprintf(body, sizeof body, "{\"text\":\"note %d\"}", i); owner("POST", "/api/v1/admin/notes", body, &o); lr_answer_free(&o); }
    int notes[LR_NOTES]; CHECK("plan: never more notes than places", lr_note_list(&A.desk, notes) == LR_NOTES);
    CHECK("plan: a page of ten, and older ones after it", owner("GET", "/api/v1/admin/notes", NULL, &o) == 200 && has(&o, "note 28\"") && !has(&o, "note 18\"") && !has(&o, "\"older\":null") && !has(&o, "lights out")); lr_answer_free(&o);
    memory_broken = true; CHECK("plan: broken memory is never a success", owner("POST", "/api/v1/admin/notes", "{\"text\":\"lost\"}", &o) == 503); lr_answer_free(&o); memory_broken = false;
    CHECK("plan: notes cleared", owner("DELETE", "/api/v1/admin/notes", NULL, &o) == 200 && lr_note_list(&A.desk, notes) == 0); lr_answer_free(&o);
    lr_app_close(&A);
}

static void test_home(void) {
    lr_answer o; m_erase(NULL); now = 100; lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("home: nothing of the owner's own at first", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && has(&o, "\"home\":{\"theme\":\"harbor\",\"hidden\":[],\"featured\":[]}")); lr_answer_free(&o);
    CHECK("home: set", owner("PUT", "/api/v1/admin/home", HOME, &o) == 200 && has(&o, "\"package:no-such\"")); lr_answer_free(&o);
    CHECK("home: guests see the name and the welcome", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && has(&o, "\"name\":\"Maple Hall\"") && has(&o, "Agua en la puerta norte.") && has(&o, "\"hidden\":[\"calculators\",\"games\"]")); lr_answer_free(&o);
    CHECK("home: guests never see a package they can't open", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && has(&o, "\"featured\":[\"guide:cpr-adult\"]")); lr_answer_free(&o);
    static const char *const wrong[] = {
        "{\"theme\":\"neon\",\"hidden\":[],\"featured\":[]}",
        "{\"theme\":\"harbor\",\"hidden\":[\"administration\"],\"featured\":[]}",
        "{\"theme\":\"harbor\",\"hidden\":[\"games\",\"games\"],\"featured\":[]}",
        "{\"theme\":\"harbor\",\"hidden\":[],\"featured\":[\"guide:a\",\"guide:b\",\"guide:c\",\"guide:d\",\"guide:e\"]}",
        "{\"theme\":\"harbor\",\"hidden\":[],\"featured\":[\"guide:../x\"]}",
        "{\"theme\":\"harbor\",\"hidden\":[],\"featured\":[\"http://example.com\"]}",
        "{\"theme\":\"harbor\",\"name\":\"two\\nlines\",\"hidden\":[],\"featured\":[]}",
        "{\"theme\":\"harbor\",\"welcome\":{\"es\":\"sin ingles\"},\"hidden\":[],\"featured\":[]}",
        "{\"theme\":\"harbor\",\"hidden\":[],\"featured\":[],\"script\":\"x\"}",
        "{\"theme\":\"harbor\",\"featured\":[]}"
    };
    for (size_t i = 0; i < sizeof wrong / sizeof *wrong; i++) { CHECK(wrong[i], owner("PUT", "/api/v1/admin/home", wrong[i], &o) == 400); lr_answer_free(&o); }
    lr_app_close(&A); lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    CHECK("home: kept after a restart", A.store.home.theme == 1 && !strcmp(A.store.home.name, "Maple Hall") && A.store.home.featured_count == 2 && !strcmp(A.store.home.featured[0], "guide:cpr-adult") && strstr(A.store.home.welcome, "north door"));
    owner("PUT", "/api/v1/admin/home", "{\"theme\":\"forest\",\"name\":\"Maple Hall\",\"hidden\":[\"games\",\"checklists\",\"meet\"],\"featured\":[]}", &o); lr_answer_free(&o);
    lr_app_close(&A); lr_app_open(&A, &P, NULL); A.time_quality = 2; A.time_base = 1800000000 - (int64_t)now;
    int at = m_find("home");
    CHECK("home: later topics are kept where older versions don't look", A.store.home.hidden == (1u << 11 | 1u << 12 | 1u << 13) && at >= 0 && kv[at].data[12 + 3] == 3 && (kv[at].data[12 + 4] | kv[at].data[12 + 5] << 8) == 1 << 11);
    memory_broken = true; CHECK("home: broken memory is never a success", owner("PUT", "/api/v1/admin/home", "{\"theme\":\"harbor\",\"hidden\":[],\"featured\":[]}", &o) == 503); lr_answer_free(&o); memory_broken = false;
    CHECK("home: and the old settings stay", A.store.home.theme == 1);

    CHECK("notice: without English it is refused", owner("POST", "/api/v1/admin/announcements", "{\"level\":\"info\",\"title\":{\"es\":\"a\"},\"message\":{\"en\":\"b\"},\"expires\":null}", &o) == 400 && has(&o, "title")); lr_answer_free(&o);
    CHECK("notice: important, pinned, with a category", owner("POST", "/api/v1/admin/announcements", NOTICE("important", "\"pinned\":true,\"category\":\"supplies\","), &o) == 200 && has(&o, "\"level\":\"important\"") && has(&o, "\"pinned\":true") && has(&o, "\"category\":\"supplies\"")); lr_answer_free(&o);
    CHECK("notice: an unknown category is refused", owner("POST", "/api/v1/admin/announcements", NOTICE("info", "\"category\":\"gossip\","), &o) == 400 && has(&o, "category")); lr_answer_free(&o);
    CHECK("notice: it may not end before it starts", owner("POST", "/api/v1/admin/announcements", "{\"level\":\"info\",\"title\":{\"en\":\"a\"},\"message\":{\"en\":\"b\"},\"starts\":1800007200,\"expires\":1800003600}", &o) == 400 && has(&o, "expires")); lr_answer_free(&o);
    CHECK("notice: scheduled for later", owner("POST", "/api/v1/admin/announcements", NOTICE("urgent", "\"starts\":1800003600,"), &o) == 200); lr_answer_free(&o);
    CHECK("notice: guests don't see it yet", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && !has(&o, "\"level\":\"urgent\"") && has(&o, "\"level\":\"important\"")); lr_answer_free(&o);
    A.time_quality = 0; CHECK("notice: hidden while the time is unknown", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && !has(&o, "\"level\":\"urgent\"")); lr_answer_free(&o);
    A.time_quality = 2; now += 3600; CHECK("notice: there when its time has come", ask(LR_NET_GUEST, "GET", "/api/v1/public/bootstrap", NULL, &o) == 200 && has(&o, "\"level\":\"urgent\"") && has(&o, "\"starts\":1800003600")); lr_answer_free(&o);
    lr_app_close(&A); lr_app_open(&A, &P, NULL);
    CHECK("notice: start and level kept after a restart", A.store.notice_count == 2 && A.store.notices[1].starts == 1800003600 && A.store.notices[1].level == 1 && A.store.notices[0].level == 2 && !A.store.notices[0].starts);
    lr_app_close(&A);
}
/* Files on the pretend card. Parent folders are made as needed. */
static void put_file(const char *folder, const char *name, const char *text) {
    char path[512]; snprintf(path, sizeof path, "%s/%s", folder, name);
    for (char *s = strchr(path + strlen(folder) + 1, '/'); s; s = strchr(s + 1, '/')) { *s = 0; mkdir(path, 0700); *s = '/'; }
    FILE *f = fopen(path, "wb"); if (f) { fputs(text, f); fclose(f); }
}
static bool there(const char *folder, const char *name) { char path[512]; struct stat info; snprintf(path, sizeof path, "%s/%s", folder, name); return !stat(path, &info); }
#define INDEX_TEXT "{\"items\":[]}"
static void package_on_card(const char *folder, const char *id, const char *needs) {
    char sha[65], manifest[800], name[120]; uint8_t h[32]; lr_sha_of(INDEX_TEXT, strlen(INDEX_TEXT), h); lr_hex(sha, h, 32);
    snprintf(manifest, sizeof manifest, "{\"schema\":\"liferaft.content-manifest/1\",\"id\":\"%s\",\"version\":\"1.0.0\",\"title\":{\"en\":\"Example %s\"},\"publisher\":\"Made-up press\",\"created\":\"2026-12-24\",\"visibility\":\"public\",\"compatibility\":{\"products\":[\"mini\"],\"min_mini\":\"0.1.0\"},\"dependencies\":[%s],\"index\":\"index.json\",\"files\":[{\"path\":\"index.json\",\"size\":%zu,\"sha256\":\"%s\"}]}", id, id, needs, strlen(INDEX_TEXT), sha);
    snprintf(name, sizeof name, "liferaft/packages/%s/index.json", id); put_file(folder, name, INDEX_TEXT);
    snprintf(name, sizeof name, "liferaft/packages/%s/manifest.json", id); put_file(folder, name, manifest);
}
static void test_content(const char *folder) {
    lr_answer o; m_erase(NULL); now = 0; card_now = LR_CARD_OK; snprintf(P.card_root, sizeof P.card_root, "%s", folder);
    package_on_card(folder, "alpha", ""); package_on_card(folder, "beta", "{\"id\":\"alpha\"}");
    put_file(folder, "liferaft/packages/alpha/junk/deep/er/x.bin", "x");
    put_file(folder, "liferaft/packages/.trash-old/a/b.txt", "left over");
    lr_app_open(&A, &P, NULL);
    CHECK("content: both read, and a cut-off deletion is cleared", A.packages.count == 2 && !there(folder, "liferaft/packages/.trash-old"));
    CHECK("content: publisher, date and unreadable folders for the owner", owner("GET", "/api/v1/admin/state", NULL, &o) == 200 && has(&o, "\"publisher\":\"Made-up press\",\"created\":\"2026-12-24\"") && has(&o, "\"unreadable\":0")); lr_answer_free(&o);
    CHECK("content: the owner reads a package's list before guests can", owner("GET", "/api/v1/admin/package-index/alpha", NULL, &o) == 200 && o.length == strlen(INDEX_TEXT) && strstr(o.file, "/liferaft/packages/alpha/index.json")); lr_answer_free(&o);
    CHECK("content: guests can't", ask(LR_NET_GUEST, "GET", "/api/v1/admin/package-index/alpha", NULL, &o) == 404); lr_answer_free(&o);
    CHECK("content: a list of nothing is not found", owner("GET", "/api/v1/admin/package-index/gamma", NULL, &o) == 404); lr_answer_free(&o);
    lr_package *alpha = lr_packages_find(&A.packages, "alpha");
    char hex[65], body[160], wrong[160]; lr_hex(hex, alpha->manifest_sha, 32);
    snprintf(body, sizeof body, "{\"manifest_sha256\":\"%s\"}", hex); hex[0] = hex[0] == '0' ? '1' : '0'; snprintf(wrong, sizeof wrong, "{\"manifest_sha256\":\"%s\"}", hex);
    lr_packages_approve(&A.packages, alpha, true); lr_packages_step(&A.packages, 1, 0);      /* a check with an open file */
    CHECK("content: not another version than the owner saw", owner("DELETE", "/api/v1/admin/packages/alpha", wrong, &o) == 409 && has(&o, "\"changed\"")); lr_answer_free(&o);
    CHECK("content: guests can't remove", ask(LR_NET_GUEST, "DELETE", "/api/v1/admin/packages/alpha", body, &o) == 404); lr_answer_free(&o);
    CHECK("content: removed for good, also while being checked", owner("DELETE", "/api/v1/admin/packages/alpha", body, &o) == 200 && !has(&o, "\"id\":\"alpha\"") && !there(folder, "liferaft/packages/alpha") && !there(folder, "liferaft/packages/.trash-alpha"));
    CHECK("content: what needed it stops working", has(&o, "\"state\":\"incompatible\"") && A.packages.count == 1 && !A.store.approval_count); lr_answer_free(&o);
    lr_app_close(&A); lr_app_open(&A, &P, NULL); CHECK("content: still gone after a restart", A.packages.count == 1 && !lr_packages_find(&A.packages, "alpha"));
    lr_hex(hex, A.packages.list[0].manifest_sha, 32); snprintf(body, sizeof body, "{\"manifest_sha256\":\"%s\"}", hex);
    CHECK("content: the card is empty again", owner("DELETE", "/api/v1/admin/packages/beta", body, &o) == 200 && !A.packages.count); lr_answer_free(&o);
    lr_app_close(&A);
}
/* ---- A package sent from the owner's phone ---- */
typedef struct { uint8_t data[24000]; size_t len, head; } pack;
typedef struct { const char *path; size_t size; } part;
static void low_first(uint8_t *at, size_t v) { for (int i = 0; i < 4; i++) at[i] = (uint8_t)(v >> (8 * i)); }
/* "LRPACK01", the sizes, the manifest, the signature, then the files. A file's bytes follow from its name. */
static void make_pack(pack *p, const char *id, const char *version, const char *needs, const part *files, int count, size_t signature) {
    static uint8_t body[20000];
    char list[1200] = "", manifest[2000];
    size_t used = 0, n = 0;
    for (int i = 0; i < count; i++) {
        for (size_t k = 0; k < files[i].size; k++) body[used + k] = (uint8_t)(files[i].path[0] + k % 251 + (k == 0 ? (size_t)version[2] : 0));
        uint8_t h[32]; char sha[65]; lr_sha_of(body + used, files[i].size, h); lr_hex(sha, h, 32);
        n += (size_t)snprintf(list + n, sizeof list - n, "%s{\"path\":\"%s\",\"size\":%zu,\"sha256\":\"%s\"}", i ? "," : "", files[i].path, files[i].size, sha);
        used += files[i].size;
    }
    int m = snprintf(manifest, sizeof manifest, "{\"schema\":\"liferaft.content-manifest/1\",\"id\":\"%s\",\"version\":\"%s\",\"title\":{\"en\":\"Trail %s\"},\"publisher\":\"Made-up press\",\"created\":\"2026-12-24\",\"visibility\":\"public\",\"compatibility\":{\"products\":[\"mini\"],\"min_mini\":\"0.1.0\"},\"dependencies\":[%s],\"index\":\"index.json\",\"files\":[%s]}", id, version, id, needs, list);
    memcpy(p->data, "LRPACK01", 8);
    low_first(p->data + 8, (size_t)m);
    low_first(p->data + 12, signature);
    memcpy(p->data + 16, manifest, (size_t)m);
    memset(p->data + 16 + m, 7, signature);
    p->head = 16 + (size_t)m + signature;
    memcpy(p->data + p->head, body, used);
    p->len = p->head + used;
}
/* One request with these bytes, handed over in steps. A cut-off one stops after cut bytes. */
static int send_part(uint64_t offset, const uint8_t *data, size_t len, size_t step, size_t cut, lr_answer *o) {
    char path[64], id[65], cookie[80], token[65];
    strcpy(token, lr_session_new(&A.auth, id)->token); snprintf(cookie, sizeof cookie, "lr_owner=%s", id);
    snprintf(path, sizeof path, "/api/v1/admin/incoming/%llu", (unsigned long long)offset);
    lr_request q = { LR_NET_OWNER, "POST", path, len, "liferaft", NULL, cookie, "application/octet-stream", "1", token, NULL, NULL, 0 };
    A.store.config.provisioned = 1;
    if (lr_app_begin(&A, &q, o) == LR_WANTS_UPDATE) {
        size_t sent = cut < len ? cut : len;
        for (size_t at = 0; at < sent; at += step) if (!lr_app_update_data(&A, data + at, step < sent - at ? step : sent - at)) break;
        lr_app_update_end(&A, sent == len, o);
    }
    lr_session_end(&A.auth, NULL);
    return o->status;
}
static void settle(void) { for (int i = 0; i < 4000 && lr_app_background(&A); i++) {} }
/* The whole of a package, in requests of the given size */
static bool send_all(const pack *p, size_t request) {
    lr_answer o;
    bool good = true;
    for (size_t at = A.incoming.state == LR_IN_PARTIAL ? (size_t)A.incoming.received : 0; good && at < p->len; at += request) {
        good = send_part(at, p->data + at, request < p->len - at ? request : p->len - at, 997, (size_t)-1, &o) == 200;
        lr_answer_free(&o);
    }
    settle();
    return good;
}
static void test_incoming(const char *folder) {
    static pack one, two, bad;
    static const part trail[] = { { "index.json", 40 }, { "maps/area.bin", 9000 }, { "maps/note.txt", 300 } }, base[] = { { "index.json", 12 } };
    char root[400]; snprintf(root, sizeof root, "%s/phone", folder); mkdir(root, 0700);
    lr_answer o; m_erase(NULL); now = 0; card_now = LR_CARD_OK; card_total = card_left = 1u << 30; snprintf(P.card_root, sizeof P.card_root, "%.120s", root);
    lr_app_open(&A, &P, NULL);
    make_pack(&one, "trail", "1.0.0", "{\"id\":\"base\"}", trail, 3, 0);
    CHECK("phone: nothing arriving at first", A.incoming.state == LR_IN_NONE && owner("GET", "/api/v1/admin/state", NULL, &o) == 200 && has(&o, "\"incoming\":null")); lr_answer_free(&o);
    CHECK("phone: the head byte by byte", send_part(0, one.data, one.head + 100, 1, (size_t)-1, &o) == 200 && has(&o, "\"incoming\":{\"state\":\"partial\",\"id\":\"trail\"")); lr_answer_free(&o);
    CHECK("phone: what arrived is counted, and nothing is listed yet", A.incoming.received == one.head + 100 && A.incoming.total == one.len && !A.packages.count);
    CHECK("phone: another place in the file is refused", send_part(7, one.data + 7, 10, 10, (size_t)-1, &o) == 409 && has(&o, "\"changed\"")); lr_answer_free(&o);
    CHECK("phone: a cut-off request keeps what came", send_part(one.head + 100, one.data + one.head + 100, 5000, 997, 3000, &o) == 200 && A.incoming.received == one.head + 3100); lr_answer_free(&o);
    lr_app_close(&A); lr_app_open(&A, &P, NULL);
    CHECK("phone: still there after a restart", A.incoming.state == LR_IN_PARTIAL && A.incoming.received == one.head + 3100 && A.incoming.total == one.len);
    CHECK("phone: the rest arrives and is checked", send_all(&one, 4096) && A.incoming.state == LR_IN_NONE);
    CHECK("phone: then it is on the card, private, and waits for what it needs", A.packages.count == 1 && lr_packages_state(&A.packages, &A.packages.list[0]) == LR_PKG_INCOMPATIBLE && there(root, "liferaft/packages/trail/maps/area.bin") && there(root, "liferaft/packages/trail/manifest.json") && !there(root, "liferaft/packages/.incoming"));
    CHECK("phone: it is in the log", owner("GET", "/api/v1/admin/log", NULL, &o) == 200 && has(&o, "package_received")); lr_answer_free(&o);
    make_pack(&two, "base", "1.0.0", "", base, 1, 0);
    CHECK("phone: what it needs arrives the same way", send_all(&two, 24000) && A.packages.count == 2 && lr_packages_state(&A.packages, lr_packages_find(&A.packages, "trail")) == LR_PKG_PRIVATE);
    CHECK("phone: the same package again is refused", send_part(0, one.data, 2000, 2000, (size_t)-1, &o) == 409 && has(&o, "\"conflict\"") && A.incoming.state == LR_IN_NONE); lr_answer_free(&o);
    lr_packages_approve(&A.packages, lr_packages_find(&A.packages, "trail"), true); settle();
    CHECK("phone: published", lr_packages_public_file(&A.packages, "trail", "maps/note.txt") != NULL);
    make_pack(&two, "trail", "1.1.0", "", trail, 3, 0);
    two.data[two.head + 5000] ^= 1;
    CHECK("phone: a damaged upload changes nothing on the card", send_all(&two, 4096) && A.incoming.state == LR_IN_DAMAGED && lr_packages_public_file(&A.packages, "trail", "maps/note.txt") && !strcmp(lr_packages_find(&A.packages, "trail")->version, "1.0.0") && !there(root, "liferaft/packages/.incoming"));
    two.data[two.head + 5000] ^= 1;
    CHECK("phone: a newer version replaces the old one, private until published again", send_all(&two, 4096) && !strcmp(lr_packages_find(&A.packages, "trail")->version, "1.1.0") && lr_packages_state(&A.packages, lr_packages_find(&A.packages, "trail")) == LR_PKG_CHANGED && !lr_packages_public_file(&A.packages, "trail", "maps/note.txt") && !there(root, "liferaft/packages/.trash-trail"));
    make_pack(&one, "trail", "1.2.0", "", trail, 3, 0);
    CHECK("phone: started", send_part(0, one.data, one.head + 500, 997, (size_t)-1, &o) == 200); lr_answer_free(&o);
    CHECK("phone: looking at the card again keeps it", owner("POST", "/api/v1/admin/packages/scan", NULL, &o) == 200 && A.incoming.state == LR_IN_PARTIAL && A.incoming.received == one.head + 500); lr_answer_free(&o);
    CHECK("phone: guests can't discard it", ask(LR_NET_GUEST, "DELETE", "/api/v1/admin/incoming", NULL, &o) == 404); lr_answer_free(&o);
    CHECK("phone: the owner discards it", owner("DELETE", "/api/v1/admin/incoming", NULL, &o) == 200 && has(&o, "\"incoming\":null") && !there(root, "liferaft/packages/.incoming")); lr_answer_free(&o);
    /* What the card can't take */
    make_pack(&bad, "x", "1.0.0", "", trail, 3, 70);
    CHECK("phone: a signature that doesn't fit is refused", send_part(0, bad.data, bad.len, 997, (size_t)-1, &o) == 400 && has(&o, "bad_signature")); lr_answer_free(&o);
    static const char *const names[][2] = { { "index.json", "MANIFEST.JSON" }, { "index.json", "manifest.sig" }, { "index.json", "a." }, { "index.json", "a./b" }, { "index.json", "INDEX.JSON" }, { "index.json", "Index.json/x" } };
    for (size_t i = 0; i < sizeof names / sizeof *names; i++) {
        part two_files[] = { { names[i][0], 10 }, { names[i][1], 10 } };
        make_pack(&bad, "x", "1.0.0", "", two_files, 2, 0);
        CHECK("phone: names that a FAT card would mix up are refused", send_part(0, bad.data, bad.len, 997, (size_t)-1, &o) == 400 && has(&o, "damaged")); lr_answer_free(&o);
    }
    make_pack(&bad, "x", "1.0.0", "", trail, 3, 0);
    bad.data[3] = 'x';
    CHECK("phone: not a package", send_part(0, bad.data, bad.len, 997, (size_t)-1, &o) == 400 && has(&o, "damaged")); lr_answer_free(&o);
    bad.data[3] = 'A'; low_first(bad.data + 8, 200000);
    CHECK("phone: a manifest that says it is huge", send_part(0, bad.data, bad.len, 997, (size_t)-1, &o) == 400); lr_answer_free(&o);
    CHECK("phone: a head cut off changes nothing", send_part(0, one.data, one.len, 997, 30, &o) == 400 && A.incoming.state == LR_IN_NONE); lr_answer_free(&o);
    CHECK("phone: more than the file is refused", send_part(0, one.data, one.len + 1, one.len + 1, (size_t)-1, &o) == 400); lr_answer_free(&o);
    CHECK("phone: an empty request", send_part(0, one.data, 0, 1, (size_t)-1, &o) == 413); lr_answer_free(&o);
    CHECK("phone: a request that is too long", send_part(0, one.data, LR_PACK_MOST + 1, 997, 0, &o) == 413); lr_answer_free(&o);
    lr_request q = { LR_NET_GUEST, "POST", "/api/v1/admin/incoming/0", 4, "liferaft", NULL, NULL, "application/octet-stream", "1", NULL, NULL, NULL, 0 };
    CHECK("phone: guests can't send", lr_app_begin(&A, &q, &o) == LR_ANSWERED && o.status == 404); lr_answer_free(&o);
    q.net = LR_NET_OWNER;
    CHECK("phone: nobody signed in", lr_app_begin(&A, &q, &o) == LR_ANSWERED && o.status == 401); lr_answer_free(&o);
    card_left = one.len / 2;
    CHECK("phone: a card without room", send_part(0, one.data, one.len, 997, (size_t)-1, &o) == 409 && has(&o, "\"full\"")); lr_answer_free(&o);
    card_left = 1u << 30;
    card_now = LR_CARD_NONE; lr_app_background(&A);
    CHECK("phone: no card", send_part(0, one.data, one.len, 997, (size_t)-1, &o) == 503); lr_answer_free(&o);
    card_now = LR_CARD_OK; lr_app_background(&A);
    /* One upload at a time: a package or an update file */
    char id[65], cookie[80], token[65]; strcpy(token, lr_session_new(&A.auth, id)->token); snprintf(cookie, sizeof cookie, "lr_owner=%s", id);
    lr_request arriving = { LR_NET_OWNER, "POST", "/api/v1/admin/incoming/0", one.len, "liferaft", NULL, cookie, "application/octet-stream", "1", token, NULL, NULL, 0 };
    lr_request update = arriving; update.path = "/api/v1/admin/firmware"; update.length = 1000;
    lr_answer first;
    CHECK("phone: an upload begins", lr_app_begin(&A, &arriving, &first) == LR_WANTS_UPDATE);
    CHECK("phone: no update file meanwhile", lr_app_begin(&A, &update, &o) == LR_ANSWERED && o.status == 409 && has(&o, "\"busy\"")); lr_answer_free(&o);
    CHECK("phone: and no second package", lr_app_begin(&A, &arriving, &o) == LR_ANSWERED && o.status == 409 && has(&o, "\"busy\"")); lr_answer_free(&o);
    lr_app_update_end(&A, false, &first); lr_answer_free(&first);
    arriving.path = "/api/v1/admin/incoming/1e3";
    CHECK("phone: the place in the file is a number", lr_app_begin(&A, &arriving, &o) == LR_ANSWERED && o.status == 404); lr_answer_free(&o);
    arriving.path = "/api/v1/admin/incoming/0"; arriving.type = "application/json";
    CHECK("phone: only bytes", lr_app_begin(&A, &arriving, &o) == LR_ANSWERED && o.status == 415); lr_answer_free(&o);
    lr_session_end(&A.auth, NULL);
    lr_app_close(&A); card_total = card_left = 1000;
}
/* Random and slightly damaged input must never crash. The checks are the sanitizers. */
static void test_garbage(const char *folder, int seconds) {
    static const char *const good[] = { SETUP_BODY, "{\"level\":\"info\",\"title\":{\"en\":\"a\",\"es\":\"\\u00f1\"},\"message\":{\"en\":\"b\"},\"source\":{\"en\":\"c\"},\"expires\":null}", "{\"passphrase\":\"a\",\"backup\":{\"schema\":\"liferaft.settings-backup/1\",\"firmware\":\"0.1.0\",\"created\":null,\"kdf\":\"pbkdf2-sha256\",\"rounds\":60000,\"salt\":\"00000000000000000000000000000000\",\"nonce\":\"000000000000000000000000\",\"data\":\"00000000000000000000000000000000000000\"}}", "{\"mode\":\"TRAVEL\",\"conservation_on_minutes\":15,\"conservation_period_minutes\":60,\"standby_checkin_minutes\":30,\"storage_checkin_hours\":24}", "{\"schema\":\"liferaft.content-manifest/1\",\"id\":\"x\",\"version\":\"1.0.0\",\"title\":{\"en\":\"X\"},\"publisher\":\"P\",\"created\":\"2026-12-24\",\"visibility\":\"public\",\"compatibility\":{\"products\":[\"mini\"],\"min_mini\":\"0.1.0\"},\"dependencies\":[{\"id\":\"y\"}],\"index\":\"i.json\",\"files\":[{\"path\":\"i.json\",\"size\":1,\"sha256\":\"0000000000000000000000000000000000000000000000000000000000000000\"}]}", POST_TEXT("hello"), HOME };
    static const char *const paths[] = { "/api/v1/setup/commit", "/api/v1/admin/announcements", "/api/v1/admin/restore", "/api/v1/admin/power", "", "/api/v1/public/messages", "/api/v1/admin/home" }; char name[300], path[400]; snprintf(P.card_root, sizeof P.card_root, "%s", folder); snprintf(name, sizeof name, "mkdir -p '%s/liferaft/packages/x' && printf x > '%s/liferaft/packages/x/i.json'", folder, folder); if (system(name)) failed++;
    snprintf(path, sizeof path, "%s/liferaft/packages/x/manifest.json", folder); time_t stop = time(NULL) + seconds; long rounds = 0; uint8_t in[600], out[700]; card_now = LR_CARD_OK; m_erase(NULL); lr_app_open(&A, &P, NULL);
    while (time(NULL) < stop) {
        int which = (int)(rnd() % 7); char *t = strdup(good[which]); size_t n = strlen(t); for (unsigned k = rnd() % 6; k && n; k--) { size_t at = rnd() % n; switch (rnd() % 4) { case 0: t[at] = (char)(rnd() | 1); break; case 1: t[at] = "{}[]\",:\\0-"[rnd() % 10]; break; case 2: memmove(t + at, t + at + 1, n - at); n--; break; default: t[at] = 0; n = strlen(t); if (!n) { t[0] = '1'; n = 1; } } }
        if (which == 4) { FILE *f = fopen(path, "wb"); fwrite(t, 1, n, f); fclose(f); lr_packages_scan(&A.packages); if (A.packages.count) { lr_packages_approve(&A.packages, &A.packages.list[0], true); for (int i = 0; i < 5; i++) lr_packages_step(&A.packages, 100, 0); } }
        else { lr_answer o; lr_request q = { LR_NET_OWNER, which == 6 ? "PUT" : "POST", paths[which], n, "liferaft", NULL, NULL, "application/json", "1", NULL, NULL, NULL, 0 }; char id[65], cookie[80], token[65]; A.store.config.provisioned = which != 0; if (which) { strcpy(token, lr_session_new(&A.auth, id)->token); snprintf(cookie, sizeof cookie, "lr_owner=%s", id); q.cookie = cookie; q.token = token; if (which == 3) q.method = "PUT"; } if (which == 5) { q.net = LR_NET_GUEST; q.from = 1 + rnd() % 40; A.board.rules.mode = LR_BOARD_OPEN; A.board.all.tokens = 20; memset(A.board.posting, 0, sizeof A.board.posting); } A.auth.wait_until = 0; A.store.config.pass_rounds = 1000; if (lr_app_begin(&A, &q, &o) == LR_WANTS_BODY) lr_app_body(&A, t, n, &o); if (!o.status) failed++; lr_answer_free(&o); while (A.store.notice_count > 6) lr_store_notices(&A.store, A.store.notices, 1); }
        free(t); size_t len = rnd() % sizeof in; m_random(NULL, in, len); if (len > 12 && rnd() % 2) { in[2] = 1; in[4] = 0; in[5] = 1; in[6] = in[7] = 0; in[12] = 3; } lr_dns_answer(in, len, in, out, sizeof out); lr_update_facts f; lr_update_read(in, len, &f); char text[60]; m_random(NULL, (uint8_t *)text, 59); text[59] = 0; lr_version_ok(text); lr_file_path_ok(text); lr_passphrase_ok(text); lr_answer o; lr_request q = { LR_NET_GUEST, "GET", text, 0, "liferaft", text, text, text, text, text, text, text, 0 }; lr_app_begin(&A, &q, &o); lr_answer_free(&o); rounds++;
    }
    for (int i = 0; i < 300; i++) {
        static pack p; static const part two_files[] = { { "index.json", 30 }, { "a/b.txt", 50 } };
        make_pack(&p, "r", "1.0.0", "", two_files, 2, i % 3 ? 0 : 8);
        for (unsigned k = 1 + rnd() % 5; k; k--) { size_t at = rnd() % (i % 2 ? p.head : 16); p.data[at] = i % 4 ? (uint8_t)rnd() : "{}[]\",:\\0-9"[rnd() % 11]; }
        lr_answer o; card_total = card_left = 1u << 30; send_part(0, p.data, p.len - rnd() % 20, 1 + rnd() % 200, rnd() % 2 ? (size_t)-1 : rnd() % p.len, &o); lr_answer_free(&o); settle(); if (A.incoming.state != LR_IN_NONE) { send_part(A.incoming.received, p.data, 10 + rnd() % 40, 7, (size_t)-1, &o); lr_answer_free(&o); }
        rounds++;
    }
    card_total = card_left = 1000;
    lr_app_close(&A); CHECK("random input: survived", rounds > 100); printf("  random input: %ld rounds in %d s\n", rounds, seconds);
}
int main(int argc, char **argv) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    test_json(); test_names(); test_crypto(); test_button(); test_power(); test_hours(); test_dns(); test_guests(); test_store(); test_without_button(); test_update(); test_messages(); test_safety(); test_plan(); test_home(); if (argc > 1) test_content(argv[1]); if (argc > 1) test_incoming(argv[1]); if (argc > 1) test_garbage(argv[1], argc > 2 ? atoi(argv[2]) : 5); m_erase(NULL);
    printf("Firmware unit tests: %d passed, %d failed\n", passed, failed); return failed ? 1 : 0;
}
