/* Shared inside the chip layer. */
#pragma once
#include "lr_app.h"
#include "lr_http.h"
extern lr_app lr_mini;
void lr_lock(void);                       /* one at a time inside lr_mini */
void lr_unlock(void);
void lr_after_answer(lr_after after);     /* done by the main loop two seconds later */

/* lr_device.c */
const lr_platform *lr_device_open(void);
void lr_device_start_was(const char *reason);
void lr_device_card_look(void);           /* call with the lock, and only while no download runs */
bool lr_device_first_start_of_update(void);
bool lr_device_accept_update(bool works); /* false goes back to the old version and restarts */
void lr_network_quiet(bool quiet);       /* less radio power for the guest Wi-Fi: shorter range */
void lr_device_sleep(uint32_t seconds);   /* 0: until the button. Doesn't return. */
#ifdef CONFIG_LR_EMULATOR
void lr_device_pretend_card(const char *state);
#endif

/* lr_network.c */
void lr_network_open(void);
void lr_network_run(lr_run run);          /* call often */
lr_run lr_network_running(void);
bool lr_network_hotspot_up(void);
bool lr_network_names_work(void);
void lr_network_guests(uint32_t now, uint32_t session_seconds, int most);

/* lr_server.c */
void lr_server_open(void);
bool lr_server_start(lr_net net, uint16_t port);
void lr_server_stop(lr_net net);
int lr_server_downloads(void);
void lr_server_tidy(void);                 /* once a second, from the same task as start and stop */
