#include "lr_incoming.h"
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <unistd.h>

#define STAGING ".incoming"
#define SIGNATURE_MOST 80
const char *const LR_INCOMING_STATES[] = { "none", "partial", "checking", "damaged", NULL };

static bool no(lr_incoming *in, int status, const char *error) { in->error = error; in->status = status; return false; }
static uint32_t low_first(const uint8_t *at) { return at[0] | (uint32_t)at[1] << 8 | (uint32_t)at[2] << 16 | (uint32_t)at[3] << 24; }
static bool card_there(const lr_incoming *in) { const lr_platform *p = in->packages->store->p; return p->card(p->ctx) == LR_CARD_OK; }
/* Room for need bytes, with some left free: a sixteenth of the card, at most 16 MiB. */
static bool room(const lr_incoming *in, uint64_t need) {
    const lr_platform *p = in->packages->store->p;
    uint64_t total = 0, left = 0;
    if (!p->card_space(p->ctx, &total, &left)) return false;
    uint64_t spare = total / 16 < LR_PACK_SPARE ? total / 16 : LR_PACK_SPARE;
    return left >= spare && left - spare >= need;
}
static void staged(const lr_incoming *in, const char *path, char *out, size_t cap) { lr_packages_path(in->packages, STAGING, path, out, cap); }
static bool remove_staged(const lr_incoming *in) {
    char path[320];
    struct stat info;
    staged(in, "", path, sizeof path);
    return *path && (stat(path, &info) || lr_packages_remove_tree(path, sizeof path));
}
static void stop_check(lr_incoming *in) { lr_packages_check_end(&in->check); in->checked = 0; }

void lr_incoming_open(lr_incoming *in, lr_packages *k) { memset(in, 0, sizeof *in); in->packages = k; }
void lr_incoming_close(lr_incoming *in) {
    if (in->file) fclose(in->file);
    lr_free(in->start);
    stop_check(in);
    lr_packages_free(&in->one);
    lr_packages *k = in->packages;
    memset(in, 0, sizeof *in);
    in->packages = k;
}

/* What has arrived, by the files on the card. A file longer than promised is written again from its start. */
static void measure(lr_incoming *in) {
    in->received = in->head;
    in->inside = 0;
    for (in->at = 0; in->at < in->one.file_count; in->at++) {
        const lr_package_file *f = &in->one.files[in->at];
        char path[320];
        struct stat info;
        staged(in, f->path, path, sizeof path);
        if (!*path || stat(path, &info) || !S_ISREG(info.st_mode) || (uint64_t)info.st_size > f->size) return;
        in->received += (uint64_t)info.st_size;
        if ((uint32_t)info.st_size < f->size) { in->inside = (uint32_t)info.st_size; return; }
    }
}
static void complete_or_not(lr_incoming *in) {
    if (in->state == LR_IN_PARTIAL && in->received == in->total) { stop_check(in); in->state = LR_IN_CHECKING; }
}
void lr_incoming_read(lr_incoming *in) {
    if (in->streaming) return;                      /* the request in progress knows better */
    lr_incoming_close(in);
    if (!card_there(in)) return;
    char path[320];
    size_t len = 0, signature_len = 0;
    staged(in, "manifest.json", path, sizeof path);
    char *text = lr_packages_small_file(path, LR_MANIFEST_MOST, &len);
    if (!text || !lr_packages_manifest(in->packages, &in->one, NULL, text, len)) { lr_free(text); lr_packages_free(&in->one); remove_staged(in); return; }
    lr_free(text);
    staged(in, "manifest.sig", path, sizeof path);
    char *signature = lr_packages_small_file(path, SIGNATURE_MOST, &signature_len);
    if (signature) in->one.signature = lr_packages_signed(in->packages, in->one.manifest_sha, (const uint8_t *)signature, signature_len);
    lr_free(signature);
    in->head = LR_PACK_HEAD + (uint32_t)len + (uint32_t)signature_len;
    in->total = in->head + in->one.bytes;
    in->state = LR_IN_PARTIAL;
    measure(in);
    complete_or_not(in);
}

bool lr_incoming_begin(lr_incoming *in, uint64_t offset, size_t length) {
    in->error = NULL;
    in->status = 0;
    if (!card_there(in)) return no(in, 503, "storage");
    if (in->streaming || in->state == LR_IN_CHECKING) return no(in, 409, "busy");
    if (length < 1 || length > LR_PACK_MOST) return no(in, 413, "too_large");
    if (offset) {
        if (in->state != LR_IN_PARTIAL || offset != in->received) return no(in, 409, "changed");
        if (offset + length > in->total) return no(in, 400, "damaged");
        if (!room(in, in->total - in->received)) return no(in, 409, "full");
    } else {
        if (!(in->start = lr_alloc(LR_PACK_HEAD))) return no(in, 503, "not_stored");
        in->have = 0;
        in->want = LR_PACK_HEAD;
    }
    in->offset = offset;
    in->length = length;
    in->streaming = true;
    return true;
}

static bool put_file(const char *path, const void *data, size_t len) {
    FILE *f = *path ? fopen(path, "wb") : NULL;
    if (!f) return false;
    bool done = fwrite(data, 1, len, f) == len;
    return !fclose(f) && done;
}
/* No name may be both a file and a folder of other files. The card ignores the difference between big and small letters. */
static bool shape_ok(const lr_package *one) {
    for (int i = 0; i < one->file_count; i++) {
        size_t len = strlen(one->files[i].path);
        for (int j = 0; j < one->file_count; j++) if (!strncasecmp(one->files[j].path, one->files[i].path, len) && one->files[j].path[len] == '/') return false;
    }
    return true;
}
/* The head has arrived: is it a package the card can take? Only then does it replace an earlier unfinished one. */
static bool stage(lr_incoming *in) {
    uint32_t manifest_len = low_first(in->start + 8), signature_len = low_first(in->start + 12);
    const char *manifest = (const char *)in->start + LR_PACK_HEAD;
    const uint8_t *signature = in->start + LR_PACK_HEAD + manifest_len;
    lr_packages *k = in->packages;
    lr_package next;
    memset(&next, 0, sizeof next);
    bool good = lr_packages_manifest(k, &next, NULL, manifest, manifest_len) && shape_ok(&next);
    if (good && signature_len) next.signature = lr_packages_signed(k, next.manifest_sha, signature, signature_len);
    const lr_package *old = good ? lr_packages_find(k, next.id) : NULL;
    const char *error = !good ? "damaged" : next.signature == LR_SIGNED_INVALID ? "bad_signature"
        : old && !old->damaged && !memcmp(old->manifest_sha, next.manifest_sha, 32) ? "conflict"
        : !old && k->count >= LR_PACKAGES ? "full" : NULL;
    if (!error && in->offset + in->length > (uint64_t)LR_PACK_HEAD + manifest_len + signature_len + next.bytes) error = "damaged";
    /* An earlier unfinished upload makes way, so its space counts. An older version stays until the new one is complete. */
    uint64_t freed = in->state == LR_IN_PARTIAL ? in->received - in->head : 0;
    if (!error && !room(in, next.bytes > freed ? next.bytes - freed : 0)) error = "full";
    if (error) { lr_packages_free(&next); return no(in, !strcmp(error, "conflict") || !strcmp(error, "full") ? 409 : 400, error); }

    lr_packages_free(&in->one);
    stop_check(in);
    in->state = LR_IN_NONE;
    if (!remove_staged(in)) { lr_packages_free(&next); return no(in, 503, "storage"); }
    char path[320];
    staged(in, "", path, sizeof path);
    bool made = *path && !lr_packages_make_folders(in->packages, path, true);
    staged(in, "manifest.json", path, sizeof path);
    made = made && put_file(path, manifest, manifest_len);
    if (made && signature_len) { staged(in, "manifest.sig", path, sizeof path); made = put_file(path, signature, signature_len); }
    if (!made) { lr_packages_free(&next); return no(in, 503, "storage"); }
    in->one = next;
    in->head = LR_PACK_HEAD + manifest_len + signature_len;
    in->total = in->head + in->one.bytes;
    in->state = LR_IN_PARTIAL;
    in->received = in->head;
    in->at = 0;
    in->inside = 0;
    lr_free(in->start);
    in->start = NULL;
    return true;
}
static bool open_file(lr_incoming *in) {
    char path[320];
    staged(in, in->one.files[in->at].path, path, sizeof path);
    if (!*path || lr_packages_make_folders(in->packages, path, false)) return false;
    in->file = fopen(path, in->inside ? "ab" : "wb");
    if (in->file) setvbuf(in->file, NULL, _IOFBF, 4096);
    return in->file != NULL;
}
static bool write_files(lr_incoming *in, const uint8_t *data, size_t len) {
    while (len) {
        if (in->at >= in->one.file_count) return no(in, 400, "damaged");
        uint32_t size = in->one.files[in->at].size;
        if (!in->file && !open_file(in)) return no(in, 503, "storage");
        size_t take = size - in->inside < len ? size - in->inside : len;
        if (fwrite(data, 1, take, in->file) != take) return no(in, 503, "storage");
        data += take;
        len -= take;
        in->inside += (uint32_t)take;
        in->received += take;
        if (in->inside == size) {
            FILE *f = in->file;
            in->file = NULL;
            if (fclose(f)) return no(in, 503, "storage");
            in->at++;
            in->inside = 0;
        }
    }
    return true;
}
bool lr_incoming_data(lr_incoming *in, const uint8_t *data, size_t len) {
    if (!in->streaming || in->error) return false;
    while (in->start && len) {
        size_t take = in->want - in->have < len ? in->want - in->have : len;
        memcpy(in->start + in->have, data, take);
        in->have += take;
        data += take;
        len -= take;
        if (in->have < in->want) return true;
        if (in->want == LR_PACK_HEAD) {
            uint32_t manifest_len = low_first(in->start + 8), signature_len = low_first(in->start + 12);
            if (memcmp(in->start, "LRPACK01", 8) || manifest_len < 2 || manifest_len > LR_MANIFEST_MOST || signature_len > SIGNATURE_MOST) return no(in, 400, "damaged");
            uint8_t *all = lr_alloc(LR_PACK_HEAD + manifest_len + signature_len);
            if (!all) return no(in, 503, "not_stored");
            memcpy(all, in->start, LR_PACK_HEAD);
            lr_free(in->start);
            in->start = all;
            in->want = LR_PACK_HEAD + manifest_len + signature_len;
        } else if (!stage(in)) return false;
    }
    return !len || write_files(in, data, len);
}
void lr_incoming_end(lr_incoming *in) {
    if (in->file) { if (fclose(in->file) && !in->error) no(in, 503, "storage"); in->file = NULL; }
    if (in->start && !in->error) no(in, 400, "damaged");     /* cut off inside the head */
    lr_free(in->start);
    in->start = NULL;
    in->streaming = false;
    if (in->state == LR_IN_PARTIAL) { measure(in); complete_or_not(in); }
}

/* Puts the checked folder in place. An older version makes way only now, when the new one is complete. */
static bool activate(lr_incoming *in) {
    lr_packages *k = in->packages;
    char from[320], to[320], old[320];
    staged(in, "", from, sizeof from);
    lr_packages_path(k, in->one.id, "", to, sizeof to);
    lr_packages_aside(k, in->one.id, old, sizeof old);
    if (!*from || !*to || !*old) return false;
    lr_packages_stop_check(k, in->one.id);
    bool had;
    if (!lr_packages_prepare_replace(k, in->one.id, &had)) return false;
    if (had && rename(to, old)) return false;
    if (rename(from, to)) { if (had) rename(old, to); return false; }
    /* Keep the previous folder until the live package is read back and checked. */
    return true;
}
lr_incoming_news lr_incoming_step(lr_incoming *in, size_t budget) {
    if (in->state != LR_IN_CHECKING) return LR_IN_IDLE;
    int result = lr_packages_check(in->packages, &in->one, STAGING, &in->check, &in->checked, budget);
    if (!result) return LR_IN_WORKING;
    stop_check(in);
    if (!card_there(in)) { in->state = LR_IN_PARTIAL; return LR_IN_IDLE; }
    if (result < 0) { remove_staged(in); in->state = LR_IN_DAMAGED; return LR_IN_BAD; }
    if (!lr_packages_match_manifest(in->packages, &in->one, STAGING)) { in->state = LR_IN_DAMAGED; return LR_IN_BAD; }
    if (!activate(in)) { in->state = LR_IN_PARTIAL; return LR_IN_IDLE; }     /* "look at the card again" tries once more */
    char id[41];
    lr_copy(id, sizeof id, in->one.id);
    lr_packages_free(&in->one);
    in->state = LR_IN_NONE;
    lr_packages_adopt(in->packages, id);
    return LR_IN_TAKEN;
}
bool lr_incoming_discard(lr_incoming *in) {
    if (in->streaming) return false;
    lr_incoming_close(in);
    return !card_there(in) || remove_staged(in);
}
