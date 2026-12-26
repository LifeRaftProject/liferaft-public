/* One button. An action follows when the button is let go, so a long press never triggers a shorter one on the way. */
#pragma once
#include <stdbool.h>
#include <stdint.h>
typedef enum { LR_PRESS_NONE, LR_PRESS_SINGLE, LR_PRESS_DOUBLE, LR_PRESS_EXTEND, LR_PRESS_CONSERVE, LR_PRESS_OWNER } lr_press;
typedef struct { bool raw, down, started; uint32_t raw_since, down_since, up_since; int taps; } lr_button;
/* Call often, with the time in milliseconds. */
lr_press lr_button_step(lr_button *b, bool pressed, uint32_t ms);
