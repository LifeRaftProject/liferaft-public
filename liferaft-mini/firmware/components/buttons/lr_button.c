#include "lr_button.h"
enum { STEADY = 30, TAP = 800, PAUSE = 400 };
lr_press lr_button_step(lr_button *b, bool pressed, uint32_t ms) {
    if (!b->started) { b->started = true; b->raw = pressed; b->raw_since = ms; b->up_since = ms; }
    if (pressed != b->raw) { b->raw = pressed; b->raw_since = ms; }
    if (b->raw != b->down && ms - b->raw_since >= STEADY) {
        b->down = b->raw;
        if (b->down) { b->down_since = ms; return LR_PRESS_NONE; }
        uint32_t held = ms - b->down_since;
        b->up_since = ms;
        if (held < TAP) { if (++b->taps == 2) { b->taps = 0; return LR_PRESS_DOUBLE; } return LR_PRESS_NONE; }
        b->taps = 0;
        if (held >= 10000) return LR_PRESS_OWNER;
        if (held >= 4500 && held < 8000) return LR_PRESS_CONSERVE;
        if (held >= 2500 && held < 4500) return LR_PRESS_EXTEND;
        return LR_PRESS_NONE;                                  /* between two actions: nothing */
    }
    if (!b->down && b->taps && ms - b->up_since > PAUSE) { b->taps = 0; return LR_PRESS_SINGLE; }
    return LR_PRESS_NONE;
}
