/* Life Raft Mini. Starts everything and then looks after it. */
#include "lr_main.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "bootloader_random.h"
#include "driver/gpio.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "lr_board.h"
#include "lr_button.h"
#include "lr_console.h"

#if defined(CONFIG_LR_EMULATOR) && defined(CONFIG_IDF_TARGET_ESP32)
/* ESP-IDF resets the chip's timers before a restart. The emulated original ESP32 ignores that, and a late interrupt then hits the
   next start before anything is ready for it. So the emulator's build stops the timer and the watchdog of the same group by hand. */
#include "hal/mwdt_ll.h"
#include "soc/timer_group_reg.h"
static void before_restart(void) { mwdt_ll_write_protect_disable(&TIMERG0); mwdt_ll_disable(&TIMERG0); REG_WRITE(TIMG_LACTCONFIG_REG(0), 0); REG_WRITE(TIMG_INT_ENA_TIMERS_REG(0), 0); REG_WRITE(TIMG_INT_CLR_TIMERS_REG(0), 0xF); }
#elif defined(CONFIG_LR_EMULATOR)
static void before_restart(void) { }
#endif
lr_app lr_mini;
static SemaphoreHandle_t lock;
static volatile lr_after after;
static volatile int64_t after_at;
static volatile lr_press pressed;
void lr_lock(void) { xSemaphoreTake(lock, portMAX_DELAY); }
void lr_unlock(void) { xSemaphoreGive(lock); }
void lr_after_answer(lr_after what) { after_at = esp_timer_get_time() + 2000000; after = what; }
static const char *network_word(void) { return lr_network_running() == LR_RUN_OWNER ? "owner" : lr_network_running() == LR_RUN_GUEST ? "guest" : "off"; }

static void button_task(void *unused) {
    (void)unused;
#ifdef LR_PIN_BUTTON
    lr_button b = { 0 };
    for (;;) { lr_press p = lr_button_step(&b, !gpio_get_level(LR_PIN_BUTTON), (uint32_t)(esp_timer_get_time() / 1000)); if (p != LR_PRESS_NONE) pressed = p; vTaskDelay(pdMS_TO_TICKS(10)); }
#else
    vTaskDelete(NULL);
#endif
}
static void say_hello(void) { lr_buf b; lr_buf_init(&b, 1000); lr_lock(); lr_app_hello(&lr_mini, network_word(), &b); lr_unlock(); if (b.data) lr_console_write(b.data); lr_buf_free(&b); }
static void console_task(void *unused) {
    (void)unused;
    char line[96];
    say_hello();
    for (;;) {
        if (!lr_console_line(line, sizeof line)) continue;
#ifdef CONFIG_LR_EMULATOR
        if (!strncmp(line, "TEST card ", 10)) { lr_lock(); lr_device_pretend_card(line + 10); lr_app_background(&lr_mini); lr_unlock(); lr_console_write("TEST ok"); continue; }
        if (!strcmp(line, "TEST memory")) {
            static const char *const names[] = { "main", "httpd", "names", "console", "button", "download", "tiT", "sys_evt", "esp_timer" };
            char text[300]; int n = snprintf(text, sizeof text, "TEST memory free=%u lowest=%u largest=%u stacks-left:", (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT), (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT), (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT));
            for (size_t i = 0; i < sizeof names / sizeof names[0]; i++) { TaskHandle_t h = xTaskGetHandle(names[i]); if (h) n += snprintf(text + n, sizeof text - (size_t)n, " %s=%u", names[i], (unsigned)uxTaskGetStackHighWaterMark(h)); }
            lr_console_write(text); continue;
        }
        if (!strcmp(line, "TEST restart")) { lr_console_write("TEST ok"); esp_restart(); }
#endif
        lr_buf b;
        lr_buf_init(&b, 1000);
        lr_lock(); lr_app_serial(&lr_mini, line, network_word(), &b); lr_unlock();
        if (b.data && b.len) lr_console_write(b.data);
        lr_buf_free(&b);
    }
}
static void act_on(lr_press p) {
    uint32_t t = lr_mini.p->uptime(NULL);
    lr_lock();
    if (p == LR_PRESS_SINGLE) lr_power_extend(&lr_mini.power, t, LR_AWAKE_SECONDS);
    if (p == LR_PRESS_EXTEND) lr_power_extend(&lr_mini.power, t, LR_EXTEND_SECONDS);
    if (p == LR_PRESS_CONSERVE) lr_app_conserve(&lr_mini);
    if (p == LR_PRESS_OWNER) lr_app_open_owner_network(&lr_mini);
    lr_unlock();
    if (p == LR_PRESS_DOUBLE) say_hello();                   /* this board has nothing to show it on but the USB line */
}
/* A new version has two minutes to show that it works. Otherwise the old one comes back, also after a crash. */
static void watch_update(uint32_t t) {
    static bool decided;
    if (decided || lr_mini.update.state != LR_UP_TRIAL) return;
    if (t < 20 || (lr_network_running() == LR_RUN_NOTHING && t < 120)) return;
    decided = true;
    lr_lock();
    bool works = lr_app_selftest(&lr_mini) && lr_mini.selftest.passed;
    lr_unlock();
    /* Leave the trial visible until the bootloader has committed its decision.
       Do not block status requests while it writes the partition metadata. */
    if (!lr_device_accept_update(works)) {
        ESP_LOGE("liferaft", "Could not confirm or roll back trial");
        esp_restart();
        return;
    }
    lr_lock();
    lr_store_take_flag(&lr_mini.store, "trial");
    lr_mini.update.state = LR_UP_NONE;
    lr_mini.update.version[0] = 0;
    lr_app_update_result(&lr_mini, true);
    lr_unlock();
}
void app_main(void) {
#if defined(LR_BROKEN_FOR_TESTS) && defined(CONFIG_LR_EMULATOR)
    before_restart();
    abort();                                                 /* a version that never starts, to test the way back */
#endif
    lock = xSemaphoreCreateMutex();
    esp_log_level_set("httpd_uri", ESP_LOG_ERROR);           /* closing after an answer isn't a failure */
    lr_console_open();
    lr_server_open();
    bootloader_random_enable();                              /* the radio is still off, and the first start makes passwords */
    bool ok = lr_app_open(&lr_mini, lr_device_open(), LR_PUBLISHER_KEY);
    bootloader_random_disable();
    if (!ok) { ESP_LOGE("liferaft", "The settings memory can't be used"); vTaskDelay(pdMS_TO_TICKS(5000)); esp_restart(); }
#ifdef CONFIG_LR_EMULATOR
    lr_mini.extra_host = "127.0.0.1";
    esp_register_shutdown_handler(before_restart);
    for (int left = CONFIG_LR_EMULATOR_HOLD_BACK_KB * 1024; left > 0; left -= 1600) if (!heap_caps_malloc(1600, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)) abort();
#endif
    if (lr_device_first_start_of_update()) { lr_mini.update.state = LR_UP_TRIAL; lr_copy(lr_mini.update.version, sizeof lr_mini.update.version, lr_mini.p->version); lr_device_start_was("update"); }
    else if (lr_store_take_flag(&lr_mini.store, "trial")) { lr_app_update_result(&lr_mini, false); lr_device_start_was("rollback"); }
    lr_network_open();
    xTaskCreate(button_task, "button", 2560, NULL, 6, NULL);
    xTaskCreate(console_task, "console", 6144, NULL, 3, NULL);
    uint32_t card_looked = 0, tidied = 0;
    for (;;) {
        uint32_t t = lr_mini.p->uptime(NULL);
        lr_press p = pressed;
        if (p != LR_PRESS_NONE) { pressed = LR_PRESS_NONE; act_on(p); }
        if (after != LR_AFTER_NOTHING && esp_timer_get_time() >= after_at) {
            lr_after what = after;
            after = LR_AFTER_NOTHING;
            if (what == LR_AFTER_RESTART) { lr_network_run(LR_RUN_NOTHING); esp_restart(); }
            lr_lock(); lr_app_close_owner_network(&lr_mini); lr_unlock();
        }
        lr_lock();
        if (t - card_looked >= 5 && !lr_server_downloads()) { card_looked = t; lr_device_card_look(); }
        bool more = lr_app_background(&lr_mini);
        lr_power_wish wish = lr_app_power(&lr_mini);
        uint32_t seconds = lr_mini.store.config.hotspot.session_minutes * 60u;
        int most = lr_mini.store.config.hotspot.max_guests;
        lr_unlock();
        if (wish.sleep && lr_mini.update.state != LR_UP_TRIAL) { lr_network_run(LR_RUN_NOTHING);
#ifndef CONFIG_LR_EMULATOR
            lr_device_sleep(wish.wake_in);
#endif
        } else { lr_network_run(wish.run); lr_network_quiet(wish.quiet && wish.run == LR_RUN_GUEST); }
        lr_network_guests(t, seconds, most);
        if (t != tidied) { tidied = t; lr_server_tidy(); }
        watch_update(t);
        vTaskDelay(pdMS_TO_TICKS(more ? 5 : 100));
    }
}
