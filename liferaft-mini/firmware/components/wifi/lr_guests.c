#include "lr_guests.h"
#include <string.h>
static lr_guest *find(lr_guests *g, const uint8_t mac[6]) { for (int i = 0; i < LR_GUEST_SLOTS; i++) if (g->list[i].known && !memcmp(g->list[i].mac, mac, 6)) return &g->list[i]; return 0; }
lr_guest_answer lr_guests_join(lr_guests *g, const uint8_t mac[6], uint32_t now) {
    lr_guest *one = find(g, mac);
    if (one && one->pause_until > now) return LR_SEND_AWAY;
    if (!one) {
        for (int i = 0; i < LR_GUEST_SLOTS; i++) { lr_guest *x = &g->list[i]; if (!x->known) { one = x; break; } if (!x->here && x->pause_until <= now && (!one || x->since < one->since)) one = x; }
        if (!one) return LR_LET_IN;                            /* nothing to remember it with, but never a reason to refuse help */
        memset(one, 0, sizeof *one);
        memcpy(one->mac, mac, 6);
        one->known = true;
    }
    one->here = true; one->since = now; one->pause_until = 0;
    return LR_LET_IN;
}
void lr_guests_leave(lr_guests *g, const uint8_t mac[6]) { lr_guest *one = find(g, mac); if (one) one->here = false; }
int lr_guests_here(const lr_guests *g) { int n = 0; for (int i = 0; i < LR_GUEST_SLOTS; i++) n += g->list[i].here; return n; }
bool lr_guests_over(lr_guests *g, uint32_t now, uint32_t session, int most, uint8_t mac[6]) {
    if (!session) return false;
    bool full = lr_guests_here(g) >= most;
    for (int i = 0; i < LR_GUEST_SLOTS; i++) {
        lr_guest *one = &g->list[i];
        if (!one->here || now - one->since < session) continue;
        one->here = false;
        one->pause_until = full ? now + LR_GUEST_PAUSE : 0;
        memcpy(mac, one->mac, 6);
        return true;
    }
    return false;
}
