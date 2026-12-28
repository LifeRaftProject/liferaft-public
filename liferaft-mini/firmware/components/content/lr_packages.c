#include "lr_packages.h"
#include <dirent.h>
#include <errno.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <unistd.h>
#include "lr_json.h"

#define FILES_MOST 256
const char *const LR_PACKAGE_STATES[] = { "private", "checking", "public", "damaged", "changed", "incompatible", "private_only", NULL };
const char *const LR_SIGNATURES[] = { "none", "valid", "invalid", NULL };

void lr_packages_path(const lr_packages *k, const char *id, const char *path, char *out, size_t cap) {
    int len = snprintf(out, cap, "%s/liferaft/packages/%s%s%s", k->store->p->card_root, id, *path ? "/" : "", path);
    if (len < 0 || (size_t)len >= cap) out[0] = 0;
}
void lr_packages_open(lr_packages *k, lr_store *store, const uint8_t *key) { memset(k, 0, sizeof *k); k->store = store; k->publisher_key = key; k->job.package = -1; }
void lr_packages_check_end(lr_check *c) { if (c->file) { fclose(c->file); mbedtls_sha256_free(&c->sha); } c->file = NULL; }
static void job_end(lr_packages *k) { lr_packages_check_end(&k->job.check); k->job.package = -1; }
void lr_packages_free(lr_package *one) {
    for (int i = 0; i < one->file_count; i++) lr_free(one->files[i].path);
    lr_free(one->files); lr_free(one->title); lr_free(one->publisher);
    memset(one, 0, sizeof *one);
}
void lr_packages_clear(lr_packages *k) { job_end(k); for (int i = 0; i < k->count; i++) lr_packages_free(&k->list[i]); k->count = 0; k->unreadable = 0; }

char *lr_packages_small_file(const char *path, size_t most, size_t *len) {
    struct stat info;
    if (!*path || stat(path, &info) || !S_ISREG(info.st_mode) || info.st_size < 1 || (uint64_t)info.st_size > most) return NULL;
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    char *data = lr_alloc((size_t)info.st_size + 1);
    *len = data ? fread(data, 1, (size_t)info.st_size, f) : 0;
    fclose(f);
    if (data && *len != (size_t)info.st_size) { lr_free(data); return NULL; }
    return data;
}
static bool date_ok(const char *d) { return strlen(d) == 10 && d[0] == '2' && d[1] == '0' && d[4] == '-' && d[7] == '-'; }

/* The alpha of 0.2.0 already counts as 0.2.0 here. */
static bool new_enough(const char *own, const char *least) { char numbers[45]; lr_copy(numbers, sizeof numbers, own); numbers[strcspn(numbers, "-")] = 0; return lr_version_compare(numbers, least) >= 0; }

static bool read_files(lr_package *one, const lr_json *j, int array) {
    int count = array < 0 ? 0 : j->tokens[array].count;
    if (count < 1 || count > FILES_MOST || !(one->files = lr_alloc((size_t)count * sizeof *one->files))) return false;
    bool index = false;
    for (uint32_t t = (uint32_t)array + 1; t < j->tokens[array].next; t = j->tokens[t].next) {
        lr_reader r;
        char path[97], sha[65];
        int64_t size;
        lr_read_begin(&r, j, (int)t, "");
        if (!lr_read_text(&r, "path", path, sizeof path, 1, 96) || !lr_file_path_ok(path) || !lr_read_int(&r, "size", 1, 2147483647, &size) || !lr_read_text(&r, "sha256", sha, sizeof sha, 64, 64)) return false;
        if (!strcasecmp(path, "manifest.json") || !strcasecmp(path, "manifest.sig")) return false;   /* the folder's own names */
        lr_package_file *f = &one->files[one->file_count];
        if (!lr_unhex(f->sha, 32, sha)) return false;
        for (int i = 0; i < one->file_count; i++) if (!strcasecmp(one->files[i].path, path)) return false;   /* one file on a FAT card */
        if (!(f->path = lr_alloc(strlen(path) + 1))) return false;
        strcpy(f->path, path);
        f->size = (uint32_t)size;
        one->bytes += f->size;
        one->file_count++;
        index |= !strcmp(path, one->index);
    }
    return index;
}
static bool read_manifest(lr_packages *k, lr_package *one, const char *folder, const lr_json *j) {
    static const char *const kinds[] = { "public", "private", NULL };
    char text[330];
    lr_reader r;
    lr_read_begin(&r, j, 0, "");
    if (!lr_read_text(&r, "schema", text, sizeof text, 1, 64) || strcmp(text, "liferaft.content-manifest/1")) return false;
    if (!lr_read_text(&r, "id", one->id, sizeof one->id, 1, 40) || !lr_package_id_ok(one->id) || (folder && strcmp(one->id, folder))) return false;
    if (!lr_read_text(&r, "version", one->version, sizeof one->version, 5, 44) || !lr_version_ok(one->version)) return false;
    if (!lr_read_text(&r, "publisher", text, sizeof text, 1, 80) || !(one->publisher = lr_alloc(strlen(text) + 1))) return false;
    strcpy(one->publisher, text);
    if (!lr_read_text(&r, "created", one->created, sizeof one->created, 10, 10) || !date_ok(one->created)) return false;
    if (!lr_read_text(&r, "index", one->index, sizeof one->index, 1, 96) || !lr_file_path_ok(one->index)) return false;
    int kind = lr_read_choice(&r, "visibility", kinds);
    if (kind < 0) return false;
    one->private_class = kind == 1;
    lr_buf title;
    lr_buf_init(&title, 1000);
    if (!lr_json_languages(j, lr_json_get(j, 0, "title"), 80, &title)) { lr_buf_free(&title); return false; }
    one->title = title.data;
    int fits = lr_read_part(&r, "compatibility", LR_J_OBJECT), products = lr_json_get(j, fits, "products"), least = lr_json_get(j, fits, "min_mini");
    if (!lr_json_is(j, products, LR_J_ARRAY)) return false;
    one->incompatible = true;
    for (uint32_t t = (uint32_t)products + 1; t < j->tokens[products].next; t = j->tokens[t].next) if (lr_json_string(j, (int)t, text, sizeof text) > 0 && !strcmp(text, "mini")) one->incompatible = false;
    if (least >= 0 && (lr_json_string(j, least, text, 45) < 0 || !lr_version_ok(text))) return false;
    if (least >= 0 && !new_enough(k->store->p->version, text)) one->incompatible = true;
    return read_files(one, j, lr_read_part(&r, "files", LR_J_ARRAY));
}
bool lr_packages_manifest(lr_packages *k, lr_package *one, const char *folder, const char *text, size_t len) {
    lr_token *tokens = lr_alloc(2400 * sizeof *tokens);
    lr_json j;
    bool good = tokens && lr_json_parse(&j, text, len, tokens, 2400) && read_manifest(k, one, folder, &j);
    lr_free(tokens);
    if (good) lr_sha_of(text, len, one->manifest_sha);
    else lr_packages_free(one);
    return good;
}
lr_signed lr_packages_signed(const lr_packages *k, const uint8_t *manifest_sha, const uint8_t *signature, size_t len) {
    return k->publisher_key && lr_signature_ok(k->publisher_key, manifest_sha, signature, len) ? LR_SIGNED_VALID : LR_SIGNED_INVALID;
}
/* Only a confirmed missing directory is absent. An unreadable path is not permission to move or erase another. */
static int directory_state(const char *path) {
    struct stat info;
    if (!*path) return -1;
    if (stat(path, &info)) return errno == ENOENT ? 0 : -1;
    return S_ISDIR(info.st_mode) ? 1 : -1;
}
static void read_package(lr_packages *k, const char *folder) {
    if (!lr_package_id_ok(folder)) return;
    char path[320];
    size_t len = 0, signature_len = 0;
    lr_packages_path(k, folder, "manifest.json", path, sizeof path);
    char *text = lr_packages_small_file(path, LR_MANIFEST_MOST, &len);
    lr_package *one = &k->list[k->count];
    memset(one, 0, sizeof *one);
    if (!text || !lr_packages_manifest(k, one, folder, text, len)) { k->unreadable++; lr_free(text); return; }
    lr_free(text);
    lr_packages_path(k, folder, "manifest.sig", path, sizeof path);
    char *signature = lr_packages_small_file(path, 80, &signature_len);
    struct stat info;
    if (signature) one->signature = lr_packages_signed(k, one->manifest_sha, (const uint8_t *)signature, signature_len);
    else if (!stat(path, &info) || errno != ENOENT) one->signature = LR_SIGNED_INVALID;
    lr_free(signature);
    /* Sizes are quick to compare. The contents are checked before anything is published. */
    for (int i = 0; i < one->file_count && !one->damaged; i++) {
        lr_packages_path(k, folder, one->files[i].path, path, sizeof path);
        one->damaged = !*path || stat(path, &info) || !S_ISREG(info.st_mode) || (uint64_t)info.st_size != one->files[i].size;
    }
    lr_packages_aside(k, folder, path, sizeof path);
    one->replacement_pending = !one->damaged && one->signature != LR_SIGNED_INVALID && directory_state(path) == 1;
    k->count++;
}
/* What another package needs: present and new enough. */
static void check_needs(lr_packages *k, lr_package *one) {
    char path[320];
    size_t len = 0;
    one->lacks = false;
    lr_packages_path(k, one->id, "manifest.json", path, sizeof path);
    char *text = lr_packages_small_file(path, LR_MANIFEST_MOST, &len);
    lr_token *tokens = text ? lr_alloc(2400 * sizeof *tokens) : NULL;
    lr_json j;
    if (tokens && lr_json_parse(&j, text, len, tokens, 2400)) {
        int needs = lr_json_get(&j, 0, "dependencies");
        if (lr_json_is(&j, needs, LR_J_ARRAY)) for (uint32_t t = (uint32_t)needs + 1; t < j.tokens[needs].next; t = j.tokens[t].next) {
            char id[41], least[45] = "";
            lr_package *other = lr_json_string(&j, lr_json_get(&j, (int)t, "id"), id, sizeof id) > 0 ? lr_packages_find(k, id) : NULL;
            int v = lr_json_get(&j, (int)t, "min_version");
            if (!other || other->damaged || (v >= 0 && (lr_json_string(&j, v, least, sizeof least) < 0 || !lr_version_ok(least) || lr_version_compare(other->version, least) < 0))) one->lacks = true;
        }
    }
    lr_free(tokens); lr_free(text);
}
/* The folder that holds all packages, without a slash at the end: the card's file system refuses one. */
static void packages_folder(const lr_packages *k, char *path, size_t cap) {
    lr_packages_path(k, "", "", path, cap);
    size_t end = strlen(path);
    if (end && path[end - 1] == '/') path[end - 1] = 0;
}
/* One file or one folder with what is inside, a few levels deep. A folder is read one entry at a time and closed before
   anything in it is removed. */
static bool remove_tree(char *path, size_t cap, int depth) {
    struct stat info;
    if (stat(path, &info)) return false;
    if (!S_ISDIR(info.st_mode)) return !unlink(path);
    if (depth > 8) return false;
    size_t end = strlen(path);
    for (int entries = 0; entries < 2000; entries++) {
        DIR *folder = opendir(path);
        if (!folder) return false;
        struct dirent *e;
        while ((e = readdir(folder)) && (!strcmp(e->d_name, ".") || !strcmp(e->d_name, ".."))) {}
        int n = e ? snprintf(path + end, cap - end, "/%s", e->d_name) : 0;
        closedir(folder);
        if (!e) return !rmdir(path);
        bool done = n > 0 && (size_t)n < cap - end && remove_tree(path, cap, depth + 1);
        path[end] = 0;
        if (!done) return false;
    }
    return false;
}
bool lr_packages_remove_tree(char *path, size_t cap) { return remove_tree(path, cap, 0); }
int lr_packages_make_folders(const lr_packages *k, char *path, bool whole) {
    size_t root = strlen(k->store->p->card_root);
    if (strlen(path) <= root) return 1;
    for (char *s = path + root + 1;; s++) {
        if (*s && *s != '/') continue;
        if (*s || whole) {
            char end = *s;
            struct stat info;
            *s = 0;
            bool there = !mkdir(path, 0777) || (!stat(path, &info) && S_ISDIR(info.st_mode));
            *s = end;
            if (!there) return 1;
        }
        if (!*s) return 0;
    }
}
void lr_packages_aside(const lr_packages *k, const char *id, char *out, size_t cap) {
    int n = snprintf(out, cap, "%s/liferaft/packages/.old-%s", k->store->p->card_root, id);
    if (n < 0 || (size_t)n >= cap) out[0] = 0;
}
/* Recovery is deliberately different from deletion: never erase the only old copy.
   If both folders exist, the normal bounded check of the live one decides whether
   its backup can be removed. An unreadable or malformed live folder leaves both. */
static void settle_replaced(const lr_packages *k) {
    char path[320], old[320], home[320], trash[320], ids[LR_PACKAGES][41];
    int count = 0;
    packages_folder(k, path, sizeof path);
    DIR *folder = opendir(path);
    if (!folder) return;
    for (struct dirent *e; count < LR_PACKAGES && (e = readdir(folder));) {
        if (!strncmp(e->d_name, ".old-", 5) && lr_package_id_ok(e->d_name + 5))
            lr_copy(ids[count++], sizeof ids[0], e->d_name + 5);
    }
    closedir(folder);
    for (int i = 0; i < count; i++) {
        lr_packages_aside(k, ids[i], old, sizeof old);
        lr_packages_path(k, ids[i], "", home, sizeof home);
        lr_packages_trash(k, ids[i], trash, sizeof trash);
        if (directory_state(old) == 1 && directory_state(home) == 0 && directory_state(trash) == 0)
            rename(old, home);
    }
}
bool lr_packages_prepare_replace(const lr_packages *k, const char *id, bool *had) {
    char old[320], home[320], trash[320];
    lr_packages_aside(k, id, old, sizeof old);
    lr_packages_path(k, id, "", home, sizeof home);
    int backup = directory_state(old), live = directory_state(home);
    if (backup < 0 || live < 0 || (backup && live)) return false;
    if (backup) {
        lr_packages_trash(k, id, trash, sizeof trash);
        if (directory_state(trash) != 0 || rename(old, home)) return false;
        live = 1;
    }
    *had = live == 1;
    return true;
}
/* What a deletion that was cut off left behind. */
static void empty_trash(const lr_packages *k) {
    char path[320], found[320];
    packages_folder(k, path, sizeof path);
    for (int i = 0; i < LR_PACKAGES; i++) {
        DIR *folder = opendir(path);
        if (!folder) return;
        struct dirent *e;
        while ((e = readdir(folder))) {
            if (strncmp(e->d_name, ".trash-", 7)) continue;
            /* Older builds could leave both names after a deletion. Keep the
               ambiguous deletion marker and backup hidden, rather than
               restoring a package the owner may have deleted. */
            char old[320];
            if (lr_package_id_ok(e->d_name + 7)) {
                lr_packages_aside(k, e->d_name + 7, old, sizeof old);
                if (directory_state(old) != 0) continue;
            }
            break;
        }
        int n = e ? snprintf(found, sizeof found, "%s/%s", path, e->d_name) : 0;
        closedir(folder);
        if (!e || n < 0 || (size_t)n >= sizeof found || !remove_tree(found, sizeof found, 0)) return;
    }
}
void lr_packages_trash(const lr_packages *k, const char *id, char *out, size_t cap) {
    int n = snprintf(out, cap, "%s/liferaft/packages/.trash-%s", k->store->p->card_root, id);
    if (n < 0 || (size_t)n >= cap) out[0] = 0;
}
void lr_packages_stop_check(lr_packages *k, const char *id) { if (k->job.package >= 0 && !strcmp(k->list[k->job.package].id, id)) job_end(k); }
/* Leaves the list, and the checking of the others goes on. */
static void forget(lr_packages *k, int at) {
    if (k->job.package == at) job_end(k);
    lr_packages_free(&k->list[at]);
    for (int i = at; i + 1 < k->count; i++) k->list[i] = k->list[i + 1];
    memset(&k->list[--k->count], 0, sizeof k->list[0]);
    if (k->job.package > at) k->job.package--;
}
void lr_packages_adopt(lr_packages *k, const char *id) {
    const lr_package *old = lr_packages_find(k, id);
    if (old) forget(k, (int)(old - k->list));
    else if (k->count >= LR_PACKAGES) return;
    read_package(k, id);
    for (int i = 0; i < k->count; i++) check_needs(k, &k->list[i]);
}
void lr_packages_scan(lr_packages *k) {
    lr_packages_clear(k);
    const lr_platform *p = k->store->p;
    if (p->card(p->ctx) != LR_CARD_OK) return;
    settle_replaced(k);
    empty_trash(k);
    char path[320];
    packages_folder(k, path, sizeof path);
    DIR *folder = opendir(path);
    if (!folder) return;
    for (struct dirent *e; k->count < LR_PACKAGES && (e = readdir(folder));) if (e->d_name[0] != '.') read_package(k, e->d_name);
    closedir(folder);
    for (int i = 0; i < k->count; i++) check_needs(k, &k->list[i]);
}
lr_package *lr_packages_find(lr_packages *k, const char *id) { for (int i = 0; i < k->count; i++) if (!strcmp(k->list[i].id, id)) return &k->list[i]; return NULL; }
static lr_approval *approval(const lr_packages *k, const char *id) { for (int i = 0; i < k->store->approval_count; i++) if (!strcmp(k->store->approvals[i].id, id)) return &k->store->approvals[i]; return NULL; }
lr_package_state lr_packages_state(const lr_packages *k, const lr_package *one) {
    if (one->damaged) return LR_PKG_DAMAGED;
    if (one->private_class) return LR_PKG_PRIVATE_ONLY;
    if (one->incompatible || one->lacks) return LR_PKG_INCOMPATIBLE;
    const lr_approval *a = approval(k, one->id);
    if (!a) return LR_PKG_PRIVATE;
    if (memcmp(a->sha, one->manifest_sha, 32) || one->signature == LR_SIGNED_INVALID) return LR_PKG_CHANGED;
    return one->verified ? LR_PKG_PUBLIC : LR_PKG_CHECKING;
}
bool lr_packages_approve(lr_packages *k, lr_package *one, bool approve) {
    lr_store *s = k->store;
    lr_approval *a = approval(k, one->id), before[LR_PACKAGES];
    int count = s->approval_count;
    memcpy(before, s->approvals, sizeof before);
    if (approve) {
        if (!a && s->approval_count == LR_PACKAGES) {                       /* forget one whose package is gone */
            for (int i = 0; i < s->approval_count && !a; i++) if (!lr_packages_find(k, s->approvals[i].id)) a = &s->approvals[i];
            if (!a) return false;
        }
        if (!a) a = &s->approvals[s->approval_count++];
        memset(a, 0, sizeof *a);
        lr_copy(a->id, sizeof a->id, one->id);
        memcpy(a->sha, one->manifest_sha, 32);
    } else if (a) *a = s->approvals[--s->approval_count];
    if (!lr_store_approvals(s)) { memcpy(s->approvals, before, sizeof before); s->approval_count = count; return false; }
    if (k->job.package >= 0 && &k->list[k->job.package] == one) job_end(k);
    one->verified = false; one->checked = 0; one->fresh = approve;
    return true;
}
bool lr_packages_delete(lr_packages *k, lr_package *one) {
    int at = (int)(one - k->list);
    char from[320], to[320], old[320];
    lr_packages_path(k, one->id, "", from, sizeof from);
    lr_packages_trash(k, one->id, to, sizeof to);
    lr_packages_aside(k, one->id, old, sizeof old);
    if (!*from || !*to || !*old) return false;
    /* An explicit delete includes its replacement backup, or the next scan
       might restore a version the owner just removed. Keep the live folder
       and approval if its backup cannot be cleared. */
    int backup = directory_state(old);
    if (backup < 0 || (backup && !remove_tree(old, sizeof old, 0))) return false;
    int previous_trash = directory_state(to);
    if (previous_trash < 0 || (previous_trash && !remove_tree(to, sizeof to, 0))) return false;
    if (k->job.package == at) job_end(k);                                    /* a folder with an open file can't move */
    if (!lr_packages_approve(k, one, false)) return false;
    if (rename(from, to)) return false;
    forget(k, at);
    for (int i = 0; i < k->count; i++) check_needs(k, &k->list[i]);          /* what needed it stops working */
    remove_tree(to, sizeof to, 0);
    return true;
}
const lr_package_file *lr_packages_public_file(lr_packages *k, const char *id, const char *path) {
    const lr_package *one = lr_packages_find(k, id);
    if (!one || lr_packages_state(k, one) != LR_PKG_PUBLIC) return NULL;
    for (int i = 0; i < one->file_count; i++) if (!strcmp(one->files[i].path, path)) return &one->files[i];
    return NULL;
}
int lr_packages_check(const lr_packages *k, const lr_package *one, const char *folder, lr_check *c, int *checked, size_t budget) {
    uint8_t *block = lr_alloc(8192);
    if (!block) return 0;
    bool bad = false;
    while (budget && !bad && *checked < one->file_count) {
        const lr_package_file *f = &one->files[*checked];
        if (!c->file) {
            char path[320];
            lr_packages_path(k, folder, f->path, path, sizeof path);
            c->file = fopen(path, "rb");
            if (!c->file) { bad = true; break; }
            lr_sha_begin(&c->sha);
            c->left = f->size;
        }
        size_t want = c->left < 8192 ? c->left : 8192;
        if (want && fread(block, 1, want, c->file) != want) { bad = true; break; }
        lr_sha_add(&c->sha, block, want);
        c->left -= (uint32_t)want;
        budget = budget > want ? budget - want : 0;
        if (!c->left) {
            uint8_t sha[32], extra;
            bad = fread(&extra, 1, 1, c->file) == 1 || ferror(c->file);                    /* longer than the manifest says */
            lr_sha_end(&c->sha, sha);
            fclose(c->file);
            c->file = NULL;
            bad |= memcmp(sha, f->sha, 32) != 0;
            if (!bad) (*checked)++;
        }
    }
    lr_free(block);
    return bad ? -1 : *checked == one->file_count;
}
/* The payload check used this manifest. Before retiring a backup, also
   confirm that the live manifest and optional signature can still be read. */
bool lr_packages_match_manifest(const lr_packages *k, const lr_package *one, const char *folder) {
    char path[320];
    size_t len = 0;
    uint8_t sha[32];
    lr_packages_path(k, folder, "manifest.json", path, sizeof path);
    char *text = lr_packages_small_file(path, LR_MANIFEST_MOST, &len);
    if (!text) return false;
    lr_sha_of(text, len, sha); lr_free(text);
    if (memcmp(sha, one->manifest_sha, sizeof sha)) return false;
    lr_packages_path(k, folder, "manifest.sig", path, sizeof path);
    char *signature = lr_packages_small_file(path, 80, &len);
    if (signature) {
        bool good = lr_packages_signed(k, sha, (const uint8_t *)signature, len) == LR_SIGNED_VALID;
        lr_free(signature);
        return good;
    }
    struct stat info;
    return *path && stat(path, &info) && errno == ENOENT && one->signature == LR_SIGNED_NO;
}
bool lr_packages_step(lr_packages *k, size_t budget, uint32_t time) {
    if (k->job.package < 0) {
        for (int i = 0; i < k->count && k->job.package < 0; i++) if (k->list[i].replacement_pending || lr_packages_state(k, &k->list[i]) == LR_PKG_CHECKING) k->job.package = i;
        if (k->job.package < 0) return false;
        k->list[k->job.package].checked = 0;
    }
    lr_package *one = &k->list[k->job.package];
    int result = lr_packages_check(k, one, one->id, &k->job.check, &one->checked, budget);
    if (result < 0) {
        one->replacement_pending = false;
        job_end(k);
        /* A card that was pulled out isn't a damaged package. */
        if (k->store->p->card(k->store->p->ctx) == LR_CARD_OK) { one->damaged = true; lr_store_event(k->store, LR_EV_PACKAGE_DAMAGED, time); }
        return true;
    }
    if (result) {
        if (one->replacement_pending) {
            if (!lr_packages_match_manifest(k, one, one->id)) {
                one->replacement_pending = false;
                one->verified = false;
                if (k->store->p->card(k->store->p->ctx) == LR_CARD_OK) {
                    one->damaged = true;
                    lr_store_event(k->store, LR_EV_PACKAGE_DAMAGED, time);
                }
                job_end(k);
                return true;
            }
            char old[320];
            lr_packages_aside(k, one->id, old, sizeof old);
            if (directory_state(old) == 1) remove_tree(old, sizeof old, 0);
            /* If removal fails, retain the backup for the next scan, not an
               endless verification loop. */
            one->replacement_pending = false;
        }
        one->verified = true;
        if (one->fresh) { one->fresh = false; lr_store_event(k->store, LR_EV_PACKAGE_PUBLISHED, time); }
        job_end(k);
    }
    return true;
}
const char *lr_content_type(const char *path, bool *download) {
    static const struct { const char *end, *type; bool download; } types[] = {
        { ".json", "application/json", false }, { ".txt", "text/plain; charset=utf-8", false }, { ".html", "text/html; charset=utf-8", false }, { ".css", "text/css; charset=utf-8", false },
        { ".svg", "image/svg+xml", false }, { ".png", "image/png", false }, { ".jpg", "image/jpeg", false }, { ".jpeg", "image/jpeg", false }, { ".webp", "image/webp", false },
        { ".pdf", "application/pdf", false }, { ".mp3", "audio/mpeg", false }, { ".mp4", "video/mp4", false }, { ".csv", "text/csv; charset=utf-8", true }, { ".gpx", "application/gpx+xml", true }, { ".epub", "application/epub+zip", true }
    };
    size_t len = strlen(path);
    for (size_t i = 0; i < sizeof types / sizeof types[0]; i++) { size_t end = strlen(types[i].end); if (len > end && !strcmp(path + len - end, types[i].end)) { *download = types[i].download; return types[i].type; } }
    *download = true;
    return "application/octet-stream";
}
