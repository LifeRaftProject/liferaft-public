/* Visits on the guest hotspot. Addresses of phones stay in memory only and are never logged. */
#pragma once
#include <stdbool.h>
#include <stdint.h>
#define LR_GUEST_SLOTS 24
#define LR_GUEST_PAUSE 600
typedef struct { uint8_t mac[6]; bool known, here; uint32_t since, pause_until; } lr_guest;
typedef struct { lr_guest list[LR_GUEST_SLOTS]; } lr_guests;
typedef enum { LR_LET_IN, LR_SEND_AWAY } lr_guest_answer;
lr_guest_answer lr_guests_join(lr_guests *g, const uint8_t mac[6], uint32_t now);
void lr_guests_leave(lr_guests *g, const uint8_t mac[6]);
int lr_guests_here(const lr_guests *g);
/* Next phone whose time is over. It has to wait only when the hotspot is full. */
bool lr_guests_over(lr_guests *g, uint32_t now, uint32_t session_seconds, int most, uint8_t mac[6]);
