#include "lr_power.h"
void lr_power_begin(lr_power_state *s, bool woken) { s->awake_until = woken ? LR_AWAKE_SECONDS : 0; s->by_button = woken; }
void lr_power_extend(lr_power_state *s, uint32_t now, uint32_t seconds) { uint32_t until = now + seconds; if (until > s->awake_until) s->awake_until = until; }
#define DAY 86400u
static uint32_t since(uint32_t clock, uint16_t minute) { return (clock % DAY + DAY - minute * 60u) % DAY; }
bool lr_power_maintenance(const lr_config *c, uint32_t clock) { return c->provisioned && clock && c->hours.maintenance != LR_NEVER && since(clock, c->hours.maintenance) < LR_MAINTENANCE_SECONDS; }
lr_power_wish lr_power_decide(const lr_power_state *s, const lr_config *c, bool owner_open, uint32_t now, uint32_t clock) {
    lr_power_wish w = { LR_RUN_NOTHING, false, 0, c->power.mode == LR_MODE_CRITICAL, c->power.mode == LR_MODE_BALANCED };
    if (!c->provisioned || owner_open) { w.run = LR_RUN_OWNER; return w; }
    bool awake = now < s->awake_until, grace = !s->by_button && now < LR_GRACE_SECONDS;
    uint32_t on = c->power.on_minutes * 60u, period = c->power.period_minutes * 60u;
    switch (c->power.mode) {
        case LR_MODE_EMERGENCY: case LR_MODE_BALANCED: w.run = LR_RUN_GUEST; break;
        case LR_MODE_CONSERVATION:                           /* every start begins with the time on */
            if (now < on || awake) w.run = LR_RUN_GUEST; else { w.sleep = true; w.wake_in = period - on; }
            break;
        case LR_MODE_SCHEDULED:                              /* without the time it stays on, because help comes first */
            if (awake || !clock || since(clock, c->hours.start) < c->hours.minutes * 60u) w.run = LR_RUN_GUEST;
            else if (!grace) { w.sleep = true; w.wake_in = DAY - since(clock, c->hours.start); }
            break;
        case LR_MODE_DOCKED: case LR_MODE_STANDBY: if (awake) w.run = LR_RUN_GUEST; break;    /* stays reachable by button and USB */
        default: if (awake) w.run = LR_RUN_GUEST; else if (!grace) w.sleep = true; break;     /* STORAGE, CRITICAL, TRAVEL */
    }
    if (w.sleep && clock && c->hours.maintenance != LR_NEVER) {
        uint32_t until = DAY - since(clock, c->hours.maintenance);
        if (!w.wake_in || until < w.wake_in) w.wake_in = until;
    }
    return w;
}
