/* Who the owner is: passphrase, recovery code, sessions and the wait after wrong tries. */
#pragma once
#include "lr_config.h"

#define LR_SESSIONS 3
#define LR_IDLE_SECONDS 900
#define LR_LONGEST_SECONDS (4 * 3600)
#define LR_CODE_LENGTH 29      /* six groups of four, five dashes */

typedef struct { bool open; uint8_t id_hash[32]; char token[65]; uint32_t made, used; } lr_session;
typedef struct { lr_store *store; lr_session sessions[LR_SESSIONS]; uint32_t wait_until; } lr_auth;

void lr_auth_open(lr_auth *a, lr_store *store);     /* a wait from before the restart starts again */
bool lr_passphrase_ok(const char *passphrase);      /* 12 to 128 characters, at least 5 different ones */
bool lr_auth_set_passphrase(const lr_platform *p, lr_config *c, const char *passphrase);
void lr_auth_new_code(const lr_platform *p, lr_config *c, char out[LR_CODE_LENGTH + 1]);

typedef enum { LR_AUTH_OK, LR_AUTH_WRONG, LR_AUTH_WAIT, LR_AUTH_ERROR } lr_auth_result;
/* Both count wrong tries together. wait gets the seconds to wait, or 0. */
lr_auth_result lr_auth_passphrase(lr_auth *a, const char *typed, uint32_t *wait);
lr_auth_result lr_auth_code(lr_auth *a, const char *typed, uint32_t *wait);
lr_auth_result lr_auth_count(lr_auth *a, bool right, uint32_t *wait);
bool lr_auth_waiting(lr_auth *a, uint32_t *wait);

lr_session *lr_session_new(lr_auth *a, char id[65]);
lr_session *lr_session_find(lr_auth *a, const char *cookie_header);
void lr_session_end(lr_auth *a, const lr_session *keep);   /* ends all except keep, which may be NULL */
bool lr_session_any(lr_auth *a);
