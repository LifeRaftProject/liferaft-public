/* Synthetic host filesystem fault tests for package replacement. No card or SDK. */
#include <assert.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#include "lr_incoming.h"

/* Use real OpenSSL SHA-256 in this isolated host test only. The production
   package parser, readback, state machine, scan and filesystem code are linked. */
void mbedtls_sha256_free(mbedtls_sha256_context *c) { EVP_MD_CTX_free(c->ctx); c->ctx = NULL; }
void lr_sha_begin(lr_sha *s) { s->ctx = EVP_MD_CTX_new(); assert(s->ctx && EVP_DigestInit_ex(s->ctx, EVP_sha256(), NULL)); }
void lr_sha_add(lr_sha *s, const void *data, size_t len) { assert(EVP_DigestUpdate(s->ctx, data, len)); }
void lr_sha_end(lr_sha *s, uint8_t out[32]) { unsigned n = 0; assert(EVP_DigestFinal_ex(s->ctx, out, &n) && n == 32); mbedtls_sha256_free(s); }
void lr_sha_of(const void *data, size_t len, uint8_t out[32]) { lr_sha s; lr_sha_begin(&s); lr_sha_add(&s, data, len); lr_sha_end(&s, out); }
bool lr_signature_ok(const uint8_t key[65], const uint8_t digest[32], const uint8_t *signature, size_t len) { (void)key; (void)digest; (void)signature; (void)len; abort(); }
bool lr_store_approvals(lr_store *s) { (void)s; return true; }
void lr_store_event(lr_store *s, lr_event event, uint32_t time) { (void)s; (void)event; (void)time; }

static unsigned failed;
#define CHECK(label, express) do { if (express) printf("PASS %s\n", label); else { fprintf(stderr,"FAIL %s\n", label); failed++; } } while (0)
static bool fail_promote, fail_rollback, fail_stat, fail_cleanup, fail_move_old;
static unsigned rollback_attempts;
static char home[320], old[320], trash[320], incoming[320];
int __real_rename(const char *, const char *);
int __real_stat(const char *, struct stat *);
int __real_unlink(const char *);
int __wrap_rename(const char *from, const char *to) {
    if (!strcmp(from, home) && (!strcmp(to, old) || !strcmp(to, trash)) && fail_move_old) { errno = EIO; return -1; }
    if (!strcmp(from, incoming) && !strcmp(to, home) && fail_promote) { errno = EIO; return -1; }
    if ((!strcmp(from, old) || !strcmp(from, trash)) && !strcmp(to, home)) {
        rollback_attempts++;
        if (fail_rollback) { errno = EIO; return -1; }
    }
    return __real_rename(from, to);
}
int __wrap_stat(const char *file, struct stat *info) {
    if (fail_stat && !strcmp(file, home)) { errno = EIO; return -1; }
    return __real_stat(file, info);
}
int __wrap_unlink(const char *file) {
    if (fail_cleanup && (!strncmp(file, old, strlen(old)) || !strncmp(file, trash, strlen(trash)))) { errno = EACCES; return -1; }
    return __real_unlink(file);
}
static bool exists(const char *p) { struct stat info; return !__real_stat(p, &info); }
static lr_card_state card(void *ctx) { (void)ctx; return LR_CARD_OK; }
static bool space(void *ctx, uint64_t *total, uint64_t *free_bytes) { (void)ctx; *total = *free_bytes = 1024u * 1024u * 1024u; return true; }
typedef struct { char root[128]; lr_platform p; lr_store store; lr_packages packages; lr_incoming in; } fixture;
static void begin(fixture *f) {
    memset(f, 0, sizeof *f);
    strcpy(f->root, "/tmp/lr-package-replace-XXXXXX"); assert(mkdtemp(f->root));
    f->p.version = "0.2.0"; f->p.card = card; f->p.card_space = space;
    assert(lr_copy(f->p.card_root, sizeof f->p.card_root, f->root)); f->store.p = &f->p;
    lr_packages_open(&f->packages, &f->store, NULL); lr_incoming_open(&f->in, &f->packages);
    lr_packages_path(&f->packages, "trail", "", home, sizeof home);
    lr_packages_path(&f->packages, ".old-trail", "", old, sizeof old);
    lr_packages_path(&f->packages, ".trash-trail", "", trash, sizeof trash);
    lr_packages_path(&f->packages, ".incoming", "", incoming, sizeof incoming);
    char p[320]; lr_packages_path(&f->packages, "", "", p, sizeof p); p[strlen(p)-1] = 0;
    assert(!lr_packages_make_folders(&f->packages, p, true));
    fail_promote = fail_rollback = fail_stat = fail_cleanup = fail_move_old = false; rollback_attempts = 0;
}
static void finish(fixture *f) {
    fail_promote = fail_rollback = fail_stat = fail_cleanup = fail_move_old = false;
    lr_incoming_close(&f->in); lr_packages_clear(&f->packages);
    char p[320]; strcpy(p, f->root); assert(lr_packages_remove_tree(p, sizeof p));
}
static void write_file(const char *dir, const char *name, const char *s) {
    char p[320]; int n = snprintf(p, sizeof p, "%s/%s", dir, name); assert(n > 0 && (size_t)n < sizeof p);
    FILE *fp = fopen(p, "wb"); assert(fp); assert(fwrite(s, 1, strlen(s), fp) == strlen(s)); assert(!fclose(fp));
}
static void make_pkg(const char *dir, const char *version, const char *payload) {
    assert(!mkdir(dir, 0700));
    char manifest[1024], sha[65]; uint8_t digest[32]; lr_sha_of(payload, strlen(payload), digest); lr_hex(sha, digest, 32);
    int n = snprintf(manifest, sizeof manifest, "{\"schema\":\"liferaft.content-manifest/1\",\"id\":\"trail\",\"version\":\"%s\",\"title\":{\"en\":\"Synthetic\"},\"publisher\":\"Test\",\"created\":\"2026-01-01\",\"visibility\":\"public\",\"compatibility\":{\"products\":[\"mini\"]},\"index\":\"index.json\",\"files\":[{\"path\":\"index.json\",\"size\":%zu,\"sha256\":\"%s\"}]}", version, strlen(payload), sha);
    assert(n > 0 && (size_t)n < sizeof manifest);
    write_file(dir, "manifest.json", manifest); write_file(dir, "index.json", payload);
}
static bool version_is(fixture *f, const char *version) {
    lr_package *p = lr_packages_find(&f->packages, "trail");
    return p && !strcmp(p->version, version);
}
static bool payload_is(const char *dir, const char *s) {
    char p[320], data[80] = {0}; int n = snprintf(p, sizeof p, "%s/index.json", dir); assert(n > 0 && (size_t)n < sizeof p);
    FILE *fp = fopen(p, "rb"); if (!fp) return false;
    size_t len = fread(data, 1, sizeof data, fp); fclose(fp);
    return len == strlen(s) && !memcmp(data, s, len);
}
static void stage(fixture *f) {
    make_pkg(incoming, "2.0.0", "new bytes");
    lr_incoming_read(&f->in);
    assert(f->in.state == LR_IN_CHECKING);
}
static void background(fixture *f) {
    unsigned rounds = 0;
    while (lr_packages_step(&f->packages, 32768, 1)) assert(++rounds < 50);
}
static void interrupted_scan(void) {
    fixture f; begin(&f); make_pkg(home, "1.0.0", "old bytes"); lr_packages_scan(&f.packages); stage(&f);
    fail_promote = fail_rollback = true;
    CHECK("failed promotion and rollback leave an old copy", lr_incoming_step(&f.in, 32768) == LR_IN_IDLE && !exists(home) && (payload_is(old, "old bytes") || payload_is(trash, "old bytes")));
    fail_promote = fail_rollback = false;
    lr_packages_scan(&f.packages);
    CHECK("startup restores previous package after interrupted rename", version_is(&f, "1.0.0") && payload_is(home, "old bytes") && payload_is(incoming, "new bytes"));
    finish(&f);
}
static void interrupted_retry(void) {
    fixture f; begin(&f); make_pkg(home, "1.0.0", "old bytes"); lr_packages_scan(&f.packages); stage(&f);
    fail_promote = fail_rollback = true;
    (void)lr_incoming_step(&f.in, 32768);
    fail_rollback = false; lr_incoming_read(&f.in); assert(f.in.state == LR_IN_CHECKING);
    (void)lr_incoming_step(&f.in, 32768);
    CHECK("retry after failed rollback never deletes the only old copy", payload_is(home, "old bytes") || payload_is(old, "old bytes") || payload_is(trash, "old bytes"));
    fail_promote = false; lr_packages_scan(&f.packages); lr_incoming_read(&f.in);
    CHECK("later successful retry installs verified new bytes", lr_incoming_step(&f.in, 32768) == LR_IN_TAKEN && version_is(&f, "2.0.0") && payload_is(home, "new bytes"));
    background(&f);
    CHECK("verified replacement eventually retires old backup", !exists(old) && !exists(trash));
    finish(&f);
}
static void both_folders(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(home, "2.0.0", "new bytes");
    write_file(home, "index.json", "bad bytes"); /* same length: size alone doesn't prove integrity */
    lr_packages_scan(&f.packages);
    CHECK("scan preserves backup while live payload is unverified", payload_is(old, "old bytes") && version_is(&f, "2.0.0"));
    background(&f);
    lr_package *p = lr_packages_find(&f.packages, "trail");
    CHECK("corrupt current bytes never retire old backup or become public", payload_is(old, "old bytes") && p && p->damaged && !lr_packages_public_file(&f.packages, "trail", "index.json"));
    finish(&f);
}
static void valid_pair(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(home, "2.0.0", "new bytes");
    lr_packages_scan(&f.packages);
    CHECK("valid pair keeps old until bounded live readback", exists(old) && version_is(&f, "2.0.0"));
    background(&f);
    lr_package *p = lr_packages_find(&f.packages, "trail");
    CHECK("valid live readback retires old without approving new", p && p->verified && !exists(old) && !lr_packages_public_file(&f.packages, "trail", "index.json"));
    finish(&f);
}
static void uncertain_stat(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(home, "2.0.0", "new bytes");
    fail_stat = true; lr_packages_scan(&f.packages);
    CHECK("uncertain stat leaves both folders and never attempts restore", rollback_attempts == 0 && payload_is(home, "new bytes") && payload_is(old, "old bytes"));
    fail_stat = false; finish(&f);
}
static void explicit_delete(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(home, "2.0.0", "new bytes");
    fail_cleanup = true; lr_packages_scan(&f.packages);
    lr_package *p = lr_packages_find(&f.packages, "trail"); assert(p); assert(lr_packages_approve(&f.packages, p, true));
    bool removed = lr_packages_delete(&f.packages, p);
    CHECK("backup cleanup failure refuses explicit deletion before changing approval", !removed && f.store.approval_count == 1 && payload_is(home, "new bytes") && exists(old));
    fail_cleanup = false;
    p = lr_packages_find(&f.packages, "trail");
    if (p) (void)lr_packages_delete(&f.packages, p);
    lr_packages_scan(&f.packages);
    CHECK("successful explicit deletion never resurrects old version", !exists(home) && !exists(old) && !lr_packages_find(&f.packages, "trail"));
    finish(&f);
}
static void committed_manifest_corrupt(void) {
    fixture f; begin(&f); make_pkg(home, "1.0.0", "old bytes"); lr_packages_scan(&f.packages); stage(&f);
    write_file(incoming, "manifest.json", "malformed");
    CHECK("staging manifest damage refuses activation and leaves old live", lr_incoming_step(&f.in, 32768) == LR_IN_BAD && payload_is(home, "old bytes") && !exists(old));
    lr_packages_scan(&f.packages); background(&f);
    CHECK("old remains the visible package after damaged staging", version_is(&f, "1.0.0") && payload_is(home, "old bytes"));
    finish(&f);
}
static void malformed_live(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(home, "2.0.0", "new bytes");
    write_file(home, "manifest.json", "malformed");
    lr_packages_scan(&f.packages); background(&f);
    CHECK("malformed already-live manifest retains backup and is not public", payload_is(old, "old bytes") && !lr_packages_find(&f.packages, "trail"));
    finish(&f);
}
static void first_rename(void) {
    fixture f; begin(&f); make_pkg(home, "1.0.0", "old bytes"); lr_packages_scan(&f.packages); stage(&f);
    fail_move_old = true;
    CHECK("failed first rename leaves old and staging intact", lr_incoming_step(&f.in, 32768) == LR_IN_IDLE && payload_is(home, "old bytes") && payload_is(incoming, "new bytes"));
    fail_move_old = false; lr_incoming_read(&f.in);
    CHECK("first-rename retry follows normal checked replacement", lr_incoming_step(&f.in, 32768) == LR_IN_TAKEN && payload_is(home, "new bytes"));
    background(&f); finish(&f);
}
static void manifest_changed_after_scan(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(home, "2.0.0", "new bytes");
    lr_packages_scan(&f.packages);
    lr_package *p = lr_packages_find(&f.packages, "trail"); assert(p); assert(lr_packages_approve(&f.packages, p, true));
    write_file(home, "manifest.json", "changed since scan"); background(&f);
    p = lr_packages_find(&f.packages, "trail");
    CHECK("manifest changed after scan prevents retirement and publication", p && p->damaged && payload_is(old, "old bytes") && !lr_packages_public_file(&f.packages, "trail", "index.json"));
    finish(&f);
}
static void cleanup_retry(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(home, "2.0.0", "new bytes");
    fail_cleanup = true;
    lr_packages_scan(&f.packages); background(&f);
    CHECK("backup cleanup failure keeps live verified without repetition", exists(old) && payload_is(home, "new bytes"));
    fail_cleanup = false; lr_packages_scan(&f.packages); background(&f);
    CHECK("next scan retries verified backup cleanup", !exists(old) && payload_is(home, "new bytes"));
    finish(&f);
}
static void legacy_deletion_marker(void) {
    fixture f; begin(&f); make_pkg(old, "1.0.0", "old bytes"); make_pkg(trash, "2.0.0", "deleted bytes");
    lr_packages_scan(&f.packages); lr_packages_scan(&f.packages);
    CHECK("ambiguous legacy deletion marker prevents old version resurrection on repeated scans", !exists(home) && exists(old) && exists(trash) && !lr_packages_find(&f.packages, "trail"));
    stage(&f);
    CHECK("replacement retry does not erase or restore ambiguous deleted history", lr_incoming_step(&f.in, 32768) == LR_IN_IDLE && !exists(home) && exists(old) && exists(trash) && payload_is(incoming, "new bytes"));
    finish(&f);
}
static void standalone_trash(void) {
    fixture f; begin(&f); make_pkg(trash, "1.0.0", "deleted bytes");
    lr_packages_scan(&f.packages);
    CHECK("ordinary interrupted explicit deletion still clears standalone trash", !exists(trash) && !exists(home) && !lr_packages_find(&f.packages, "trail"));
    finish(&f);
}
int main(void) {
    interrupted_scan(); interrupted_retry(); both_folders(); valid_pair(); uncertain_stat(); explicit_delete(); committed_manifest_corrupt(); malformed_live(); first_rename(); manifest_changed_after_scan(); cleanup_retry(); legacy_deletion_marker(); standalone_trash();
    if (failed) fprintf(stderr, "%u checks failed\n", failed);
    return failed != 0;
}
