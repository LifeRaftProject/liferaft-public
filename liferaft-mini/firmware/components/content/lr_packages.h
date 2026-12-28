/* Content packages on the memory card. Guests get a file only from a package that the owner approved in exactly this
   version and whose files were all checked since the card was mounted. */
#pragma once
#include <stdio.h>
#include "lr_config.h"
#include "lr_crypto.h"

typedef enum { LR_SIGNED_NO, LR_SIGNED_VALID, LR_SIGNED_INVALID } lr_signed;
typedef enum { LR_PKG_PRIVATE, LR_PKG_CHECKING, LR_PKG_PUBLIC, LR_PKG_DAMAGED, LR_PKG_CHANGED, LR_PKG_INCOMPATIBLE, LR_PKG_PRIVATE_ONLY } lr_package_state;
extern const char *const LR_PACKAGE_STATES[];
extern const char *const LR_SIGNATURES[];
#define LR_MANIFEST_MOST (96 * 1024)
typedef struct { char *path; uint32_t size; uint8_t sha[32]; } lr_package_file;
/* Reading one file back against its manifest, a piece at a time */
typedef struct { FILE *file; lr_sha sha; uint32_t left; } lr_check;
typedef struct {
    char id[41], version[45], index[97], *title;       /* title: checked JSON */
    char *publisher, created[11];
    lr_package_file *files; int file_count, checked;
    uint64_t bytes;
    uint8_t manifest_sha[32];
    lr_signed signature;
    bool private_class, incompatible, lacks, damaged, verified, fresh, replacement_pending;    /* lacks: a package it needs isn't there */
} lr_package;
typedef struct {
    lr_store *store;
    const uint8_t *publisher_key;                      /* 65 bytes, or NULL */
    lr_package list[LR_PACKAGES]; int count, unreadable;
    struct { int package; lr_check check; } job;
} lr_packages;

void lr_packages_open(lr_packages *k, lr_store *store, const uint8_t *publisher_key);
void lr_packages_clear(lr_packages *k);
void lr_packages_scan(lr_packages *k);                 /* reads the card again; every check starts over */
lr_package *lr_packages_find(lr_packages *k, const char *id);
lr_package_state lr_packages_state(const lr_packages *k, const lr_package *one);
bool lr_packages_approve(lr_packages *k, lr_package *one, bool approve);
/* Removes a package from the card for good: its approval first, then its folder. What a power cut leaves goes at the next scan. */
bool lr_packages_delete(lr_packages *k, lr_package *one);
const lr_package_file *lr_packages_public_file(lr_packages *k, const char *id, const char *path);
/* Checks up to budget bytes. True while there is more to do. */
bool lr_packages_step(lr_packages *k, size_t budget, uint32_t time);
void lr_packages_path(const lr_packages *k, const char *id, const char *path, char *out, size_t cap);
const char *lr_content_type(const char *path, bool *download);

/* ---- For a package that is being received ---- */
/* Reads a manifest into an empty package. folder: its name must be the package's id; NULL takes any id. */
bool lr_packages_manifest(lr_packages *k, lr_package *one, const char *folder, const char *text, size_t len);
void lr_packages_free(lr_package *one);
char *lr_packages_small_file(const char *path, size_t most, size_t *len);           /* a small file, to be freed */
lr_signed lr_packages_signed(const lr_packages *k, const uint8_t *manifest_sha, const uint8_t *signature, size_t len);
/* Reads up to budget bytes of the files. 1: all match, -1: one doesn't, 0: more to read */
int lr_packages_check(const lr_packages *k, const lr_package *one, const char *folder, lr_check *c, int *checked, size_t budget);
void lr_packages_check_end(lr_check *c);
/* Confirms the manifest and optional signature still match the parsed package. */
bool lr_packages_match_manifest(const lr_packages *k, const lr_package *one, const char *folder);
bool lr_packages_remove_tree(char *path, size_t cap);
/* Makes the folders of a path below the card's root: all before the last name, and that too if whole. 0 when they are there. */
int lr_packages_make_folders(const lr_packages *k, char *path, bool whole);
void lr_packages_trash(const lr_packages *k, const char *id, char *out, size_t cap);
void lr_packages_aside(const lr_packages *k, const char *id, char *out, size_t cap);   /* where the old version waits while the new one takes its place */
/* Restores a lone replacement backup before retry, and refuses an unresolved pair. */
bool lr_packages_prepare_replace(const lr_packages *k, const char *id, bool *had);
void lr_packages_stop_check(lr_packages *k, const char *id);
/* Takes a folder that just arrived into the list, in place of an older version. Nothing else is read again. */
void lr_packages_adopt(lr_packages *k, const char *id);
