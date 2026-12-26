/* Which network runs, and when the Mini sleeps. No measuring here: a board without a battery sensor never guesses. */
#pragma once
#include "lr_config.h"
#define LR_AWAKE_SECONDS 1800      /* after a press of the button */
#define LR_EXTEND_SECONDS 3600
#define LR_GRACE_SECONDS 60        /* after power is connected, so that a cable can talk to it */
typedef enum { LR_RUN_NOTHING, LR_RUN_GUEST, LR_RUN_OWNER } lr_run;
typedef struct { uint32_t awake_until; bool by_button; } lr_power_state;
typedef struct { lr_run run; bool sleep; uint32_t wake_in; bool essentials_only, quiet; } lr_power_wish;  /* wake_in 0: only the button wakes it. quiet: less radio power */
#define LR_MAINTENANCE_SECONDS 600     /* how long after its time the owner Wi-Fi may still open by itself */
void lr_power_begin(lr_power_state *s, bool woken_by_button);
void lr_power_extend(lr_power_state *s, uint32_t now, uint32_t seconds);
lr_power_wish lr_power_decide(const lr_power_state *s, const lr_config *c, bool owner_open, uint32_t now, uint32_t clock);   /* clock: 0 when unknown */
bool lr_power_maintenance(const lr_config *c, uint32_t clock);
