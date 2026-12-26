/* Memory, card, updates and sleep of the ESP32-S3. */
#include "lr_main.h"
#include <string.h>
#include <sys/time.h>
#include <time.h>
#include "driver/gpio.h"
#include "driver/rtc_io.h"
#include "driver/sdspi_host.h"
#include "driver/spi_master.h"
#include "esp_app_desc.h"
#include "esp_heap_caps.h"
#include "esp_image_format.h"
#include "esp_ota_ops.h"
#include "esp_partition.h"
#include "esp_random.h"
#include "esp_sleep.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "esp_vfs_fat.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lr_board.h"
#include "nvs_flash.h"
#include "sdmmc_cmd.h"

#define PART "lrdata"
/* Read by the installer and by the update check. Its place is right after Espressif's description. */
#ifdef CONFIG_LR_EMULATOR
#define FOR_TESTS 1
#else
#define FOR_TESTS 0
#endif
const __attribute__((section(".rodata_custom_desc"), used)) lr_board_mark lr_mark = { LR_BOARD_MAGIC, LR_BOARD_ID, FOR_TESTS };

static nvs_handle_t kept;
static bool kept_open;
static void d_random(void *c, uint8_t *out, size_t len) { (void)c; esp_fill_random(out, len); }
static int64_t begun;                                        /* the emulator's clock goes on after a restart */
static uint32_t d_uptime(void *c) { (void)c; return (uint32_t)((esp_timer_get_time() - begun) / 1000000); }
static uint32_t d_kept_time(void *c) { (void)c; time_t t = time(NULL); return t > 1700000000 ? (uint32_t)t : 0; }
static void d_set_time(void *c, uint32_t t) { (void)c; struct timeval v = { .tv_sec = t }; settimeofday(&v, NULL); }
static bool open_kept(void) {
    if (kept_open) return true;
    esp_err_t e = nvs_flash_init_partition(PART);
    /* Only this partition, and only when it is new or its format can't be read. Never the memory card. */
    if (e == ESP_ERR_NVS_NO_FREE_PAGES || e == ESP_ERR_NVS_NEW_VERSION_FOUND) { nvs_flash_erase_partition(PART); e = nvs_flash_init_partition(PART); }
    kept_open = e == ESP_OK && nvs_open_from_partition(PART, "lr", NVS_READWRITE, &kept) == ESP_OK;
    return kept_open;
}
static int d_load(void *c, const char *key, void *out, size_t cap) {
    (void)c;
    if (!strcmp(key, "@deployment")) {
        const esp_partition_t *p = esp_partition_find_first(0x40, 0x01, "deployment");
        if (!p || esp_partition_read(p, 0, out, cap) != ESP_OK) return -1;
        const uint8_t *text = out;
        size_t n = 0;
        while (n < cap && text[n] && text[n] != 0xFF) n++;
        return n < cap ? (int)n : -1;
    }
    size_t len = cap;
    return open_kept() && nvs_get_blob(kept, key, out, &len) == ESP_OK ? (int)len : -1;
}
static bool d_save(void *c, const char *key, const void *data, size_t len) {
    (void)c;
    if (!open_kept()) return false;
    esp_err_t e = len ? nvs_set_blob(kept, key, data, len) : nvs_erase_key(kept, key);
    if (!len && e == ESP_ERR_NVS_NOT_FOUND) return true;
    return e == ESP_OK && nvs_commit(kept) == ESP_OK;
}
static bool d_erase(void *c) { (void)c; if (kept_open) nvs_close(kept); kept_open = false; nvs_flash_deinit_partition(PART); return nvs_flash_erase_partition(PART) == ESP_OK && open_kept(); }
static void d_memory(void *c, uint32_t *available, uint32_t *lowest, uint32_t *outside) {
    (void)c;
    *available = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    *lowest = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    *outside = heap_caps_get_free_size(MALLOC_CAP_SPIRAM);
}
static void d_yield(void *c) { (void)c; vTaskDelay(1); }

/* ---- Card. It is only read, and never formatted. ---- */
static lr_card_state card_state;
static lr_card_state d_card(void *c) { (void)c; return card_state; }
static bool d_card_space(void *c, uint64_t *total, uint64_t *left) { (void)c; return esp_vfs_fat_info("/card", total, left) == ESP_OK; }
#ifdef CONFIG_LR_EMULATOR
void lr_device_card_look(void) {
    static bool tried;
    if (tried) return;
    tried = true;
    /* Writable, like a real card, so that deleting on a FAT file system is tested here too. */
    esp_vfs_fat_mount_config_t m = { .format_if_mount_failed = false, .max_files = 8 };
    static wl_handle_t wl;
    card_state = esp_vfs_fat_spiflash_mount_rw_wl("/card", "card", &m, &wl) == ESP_OK ? LR_CARD_OK : LR_CARD_ERROR;
}
void lr_device_pretend_card(const char *s) { card_state = !strcmp(s, "ok") ? LR_CARD_OK : !strcmp(s, "none") ? LR_CARD_NONE : LR_CARD_ERROR; }
#else
#ifdef LR_PIN_CARD_CS
static sdmmc_card_t *card;
#endif
void lr_device_card_look(void) {
#ifdef LR_PIN_CARD_CS
    static bool bus;
    if (card) {
        if (sdmmc_get_status(card) == ESP_OK) return;
        esp_vfs_fat_sdcard_unmount("/card", card);
        card = NULL; card_state = LR_CARD_NONE;
        return;
    }
    if (!bus) {
        spi_bus_config_t b = { .mosi_io_num = LR_PIN_CARD_MOSI, .miso_io_num = LR_PIN_CARD_MISO, .sclk_io_num = LR_PIN_CARD_SCK, .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = 16384 };
        if (spi_bus_initialize(SPI2_HOST, &b, SPI_DMA_CH_AUTO) != ESP_OK) return;
        bus = true;
    }
    sdmmc_host_t host = SDSPI_HOST_DEFAULT();
    host.slot = SPI2_HOST;
    sdspi_device_config_t slot = SDSPI_DEVICE_CONFIG_DEFAULT();
    slot.gpio_cs = LR_PIN_CARD_CS;
    slot.host_id = SPI2_HOST;
    esp_vfs_fat_mount_config_t m = { .format_if_mount_failed = false, .max_files = 8 };
    esp_err_t e = esp_vfs_fat_sdspi_mount("/card", &host, &slot, &m, &card);
    if (e == ESP_OK) card_state = LR_CARD_OK;
    else { card = NULL; card_state = e == ESP_FAIL ? LR_CARD_ERROR : LR_CARD_NONE; }   /* ESP_FAIL: a card is there, but its file system isn't readable */
#endif
}
#endif

/* ---- Updates ---- */
static esp_ota_handle_t writing;
static const esp_partition_t *target;
static bool d_update_begin(void *c, size_t size) { (void)c; target = esp_ota_get_next_update_partition(NULL); return target && size <= target->size && esp_ota_begin(target, OTA_WITH_SEQUENTIAL_WRITES, &writing) == ESP_OK; }
static bool d_update_write(void *c, const void *data, size_t len) { (void)c; return esp_ota_write(writing, data, len) == ESP_OK; }
/* The chip's check says "invalid" both for damage and for a foreign signature. The file's own checksum tells which. */
static bool undamaged(void) {
    esp_partition_pos_t pos = { .offset = target->address, .size = target->size };
    esp_image_metadata_t meta;
    if (esp_image_get_metadata(&pos, &meta) != ESP_OK || !meta.image.hash_appended || meta.image_len <= 32 || meta.image_len > target->size) return false;
    uint8_t *block = lr_alloc(4096), sha[32], want[32];
    lr_sha s;
    if (!block) return false;
    size_t len = meta.image_len - 32;
    bool ok = true;
    lr_sha_begin(&s);
    for (size_t at = 0; ok && at < len; at += 4096) { size_t n = len - at < 4096 ? len - at : 4096; ok = esp_partition_read(target, at, block, n) == ESP_OK; lr_sha_add(&s, block, n); }
    lr_sha_end(&s, sha);
    lr_free(block);
    return ok && esp_partition_read(target, len, want, 32) == ESP_OK && !memcmp(sha, want, 32);
}
static lr_update_result d_update_end(void *c) {
    (void)c;
    esp_err_t e = esp_ota_end(writing);
    if (e == ESP_OK) return LR_UPDATE_OK;
    if (e != ESP_ERR_OTA_VALIDATE_FAILED) return LR_UPDATE_STORAGE;
    return undamaged() ? LR_UPDATE_BAD_SIGNATURE : LR_UPDATE_DAMAGED;
}
static void d_update_cancel(void *c) { (void)c; esp_ota_abort(writing); }
static bool d_update_start(void *c) { (void)c; return target && esp_ota_set_boot_partition(target) == ESP_OK; }
bool lr_device_first_start_of_update(void) { esp_ota_img_states_t s; return esp_ota_get_state_partition(esp_ota_get_running_partition(), &s) == ESP_OK && s == ESP_OTA_IMG_PENDING_VERIFY; }
bool lr_device_accept_update(bool works) {
    if (works && esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) return true;
    esp_ota_mark_app_invalid_rollback_and_reboot();
    return false; /* returned only if rollback failed */
}

static lr_check_result d_check(void *c, const char *id, char *detail, size_t cap) {
    (void)c;
    if (!strcmp(id, "memory")) {
        size_t now = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
        snprintf(detail, cap, "%u KB, %u KB outside", (unsigned)(now / 1024), (unsigned)(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024));
        return now < 24 * 1024 ? LR_CHECK_FAIL : heap_caps_get_total_size(MALLOC_CAP_SPIRAM) ? LR_CHECK_PASS : LR_CHECK_WARN;
    }
#ifdef CONFIG_LR_EMULATOR
    if (!strcmp(id, "hotspot")) return LR_CHECK_NONE;
#else
    if (!strcmp(id, "hotspot")) return lr_network_hotspot_up() ? LR_CHECK_PASS : LR_CHECK_FAIL;
#endif
    if (!strcmp(id, "name_service")) return lr_network_names_work() ? LR_CHECK_PASS : LR_CHECK_FAIL;
    if (!strcmp(id, "update_slot")) return esp_ota_get_next_update_partition(NULL) ? LR_CHECK_PASS : LR_CHECK_FAIL;
    return LR_CHECK_NONE;
}

void lr_device_sleep(uint32_t seconds) {
    /* Without a button and without a time, plugging it in again or its reset button starts it, and then guests get 30 minutes. */
#ifdef LR_PIN_BUTTON
    while (!gpio_get_level(LR_PIN_BUTTON)) vTaskDelay(pdMS_TO_TICKS(20));        /* otherwise it would wake at once */
    esp_sleep_pd_config(ESP_PD_DOMAIN_RTC_PERIPH, ESP_PD_OPTION_ON);
    rtc_gpio_pullup_en(LR_PIN_BUTTON);
    rtc_gpio_pulldown_dis(LR_PIN_BUTTON);
    esp_sleep_enable_ext1_wakeup_io(1ULL << LR_PIN_BUTTON, ESP_EXT1_WAKEUP_ANY_LOW);
#endif
    if (seconds) esp_sleep_enable_timer_wakeup((uint64_t)seconds * 1000000);
    esp_deep_sleep_start();
}
static const char *start_reason(void) {
    switch (esp_reset_reason()) {
        case ESP_RST_POWERON: return "power";
        case ESP_RST_BROWNOUT: return "brownout";
        case ESP_RST_SW: return "restart";
        case ESP_RST_PANIC: return "crash";
        case ESP_RST_INT_WDT: case ESP_RST_TASK_WDT: case ESP_RST_WDT: return "watchdog";
        case ESP_RST_DEEPSLEEP: return esp_sleep_get_wakeup_causes() & (1u << ESP_SLEEP_WAKEUP_EXT1) ? "button" : "timer";
        default: return "unknown";
    }
}
static lr_platform p;
void lr_device_start_was(const char *reason) { p.start_reason = reason; }
const lr_platform *lr_device_open(void) {
    begun = esp_timer_get_time();
    p = (lr_platform){ .board = LR_BOARD_ID, .address = LR_ADDRESS, .update_slots = true, .card_root = "/card", .random = d_random, .uptime = d_uptime, .kept_time = d_kept_time, .set_time = d_set_time, .load = d_load, .save = d_save, .erase_all = d_erase, .card = d_card, .card_space = d_card_space, .memory = d_memory, .update_begin = d_update_begin, .update_write = d_update_write, .update_end = d_update_end, .update_cancel = d_update_cancel, .update_start = d_update_start, .check = d_check, .yield = d_yield };
    p.start_reason = start_reason();
    p.version = esp_app_get_description()->version;
#if defined(LR_PIN_CARD_CS) || defined(CONFIG_LR_EMULATOR)
    p.card_slot = true;
#endif
#ifdef CONFIG_LR_EMULATOR
    p.button = true;
#endif
#ifdef LR_PIN_BUTTON
    p.button = true;
    rtc_gpio_deinit(LR_PIN_BUTTON);
    gpio_config_t g = { .pin_bit_mask = 1ULL << LR_PIN_BUTTON, .mode = GPIO_MODE_INPUT, .pull_up_en = GPIO_PULLUP_ENABLE };
    gpio_config(&g);
#endif
    lr_device_card_look();
    return &p;
}
