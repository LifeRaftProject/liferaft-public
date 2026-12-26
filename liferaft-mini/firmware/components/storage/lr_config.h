/* Everything the Mini remembers. Each record has a kind, a length and a checksum; a damaged record counts as missing. */
#pragma once
#include "lr_base.h"

#define LR_NOTICES 8
#define LR_NOTICE_BYTES 3200
#define LR_PACKAGES 32
#define LR_TOPIC_COUNT 14
#define LR_FEATURED 4
#define LR_REF_BYTES 72           /* "guide:" or "package:" and an id */
#define LR_HOME_NAME 40           /* characters */
#define LR_HOME_NAME_BYTES 160
#define LR_WELCOME 280            /* characters in each language */
#define LR_WELCOME_BYTES 2400     /* all languages, as sent to pages */
#define LR_LOG 64

typedef enum { LR_MODE_DOCKED, LR_MODE_STANDBY, LR_MODE_STORAGE, LR_MODE_EMERGENCY, LR_MODE_CONSERVATION, LR_MODE_CRITICAL, LR_MODE_TRAVEL, LR_MODE_BALANCED, LR_MODE_SCHEDULED } lr_mode;
extern const char *const LR_MODES[];
extern const char *const LR_ACCESS[];      /* "password", "open" */
extern const char *const LR_TOPICS[];      /* the topics on the guest home page */
extern const char *const LR_THEMES[];      /* the colors the owner may choose */

typedef struct { char ssid[33], password[64]; uint8_t open, max_guests, channel, spare; uint16_t session_minutes; } lr_hotspot;
typedef struct { char country[3], number[7]; } lr_region;
typedef struct { uint8_t mode, storage_hours; uint16_t on_minutes, period_minutes, standby_minutes; } lr_power_plan;
/* Times of day in minutes after midnight UTC. maintenance: LR_NEVER, or when the owner Wi-Fi opens by itself. */
typedef struct { uint8_t mode, spare; uint16_t start, minutes, maintenance; } lr_hours;
#define LR_NEVER 0xFFFF
typedef struct {
    uint8_t provisioned, spare[3];
    char label[5], device_id[37], owner_ssid[33], owner_password[17];
    lr_hotspot hotspot;
    lr_region region;
    lr_power_plan power;
    uint32_t pass_rounds;
    uint8_t pass_salt[16], pass_hash[32], code_salt[16], code_hash[32];
    lr_hours hours;                         /* the last one: kept in a record of its own, so that older versions still read the rest */
} lr_config;

/* level: 0 information, 1 urgent, 2 important. json: the whole notice as sent to pages. */
typedef struct { char id[11]; uint8_t level; uint32_t posted, expires, starts; char *json; } lr_notice;
/* What the owner puts on the guest home page. All zero means: nothing of their own, the first color. */
typedef struct {
    uint8_t theme, featured_count;
    uint16_t hidden;                       /* a bit for each of LR_TOPICS */
    char name[LR_HOME_NAME_BYTES + 1];
    char welcome[LR_WELCOME_BYTES + 1];    /* {"en":…}, or empty */
    char featured[LR_FEATURED][LR_REF_BYTES + 1];
} lr_home;
typedef struct { char id[41]; uint8_t sha[32]; } lr_approval;

typedef enum {
    LR_EV_NONE, LR_EV_STARTED, LR_EV_SETUP_DONE, LR_EV_SIGNED_IN, LR_EV_SIGN_IN_FAILED, LR_EV_SIGNED_OUT, LR_EV_RECOVERED, LR_EV_RECOVERY_FAILED, LR_EV_PASSPHRASE_CHANGED,
    LR_EV_RECOVERY_CODE_CHANGED, LR_EV_HOTSPOT_CHANGED, LR_EV_POWER_CHANGED, LR_EV_NOTICE_ADDED, LR_EV_NOTICE_CHANGED, LR_EV_NOTICE_REMOVED, LR_EV_PACKAGE_PUBLISHED,
    LR_EV_PACKAGE_WITHDRAWN, LR_EV_PACKAGE_DAMAGED, LR_EV_UPDATE_STORED, LR_EV_UPDATE_REFUSED, LR_EV_UPDATE_STARTED, LR_EV_UPDATE_CONFIRMED, LR_EV_UPDATE_RETURNED,
    LR_EV_BACKUP_MADE, LR_EV_BACKUP_RESTORED, LR_EV_OWNER_NETWORK_OPENED, LR_EV_OWNER_WIFI_CHANGED, LR_EV_BOARD_CHANGED, LR_EV_BOARD_CLEARED, LR_EV_HOME_CHANGED, LR_EV_PACKAGE_DELETED, LR_EV_PACKAGE_RECEIVED, LR_EV_SAFETY_CHANGED, LR_EV_SAFETY_CLEARED, LR_EV_COUNT
} lr_event;
extern const char *const LR_EVENTS[];
typedef struct { uint32_t seq, time; uint32_t event; } lr_log_entry;

typedef struct {
    const lr_platform *p;
    lr_config config;
    lr_notice notices[LR_NOTICES]; int notice_count;
    lr_approval approvals[LR_PACKAGES]; int approval_count;
    lr_home home;
    lr_log_entry log[LR_LOG]; int log_count;
    struct { uint32_t wrong, wait; } tries;
} lr_store;

/* One record with its kind and checksum. Reading gives the length, or -1 when it is missing or damaged. Writing reads back. */
int lr_record_read(const lr_platform *p, const char *key, uint32_t kind, void *out, size_t cap);
bool lr_record_write(const lr_platform *p, const char *key, uint32_t kind, const void *data, size_t len);

/* Reads everything. Makes a new identity when there is none. False when the memory can't be written. */
bool lr_store_open(lr_store *s, const lr_platform *p);
void lr_store_close(lr_store *s);
bool lr_store_config(lr_store *s, const lr_config *wish);    /* writes, reads back, and only then uses it */
bool lr_store_notices(lr_store *s, const lr_notice *list, int count); /* takes copies */
bool lr_store_home(lr_store *s, const lr_home *wish);
bool lr_store_approvals(lr_store *s);
bool lr_store_tries(lr_store *s);
void lr_store_event(lr_store *s, lr_event event, uint32_t time);
bool lr_store_flag(lr_store *s, const char *key, uint32_t value);
uint32_t lr_store_take_flag(lr_store *s, const char *key);   /* reads and removes */
bool lr_store_forget(lr_store *s, lr_config *next);          /* erases the owner; next gets the new identity */
bool lr_store_check(lr_store *s);                            /* writes, reads and removes a test value */
void lr_config_fresh(const lr_platform *p, lr_config *c);
void lr_owner_key(const lr_platform *p, char out[17]);
