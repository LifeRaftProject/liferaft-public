/* Runs the Mini's nonblocking web server (lr_serve) on ESP-IDF and lwIP. */
#include "lr_main.h"
#include "lr_board.h"
#include "lr_serve.h"
#include <fcntl.h>
#include <string.h>
#include <unistd.h>
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "lwip/sockets.h"

#ifdef CONFIG_LR_EMULATOR
enum { MOST_GUEST = 13, MOST_OWNER = 13, PER_PHONE = 0 };    /* in QEMU every guest arrives from the same gateway address */
#else
enum { MOST_GUEST = 13, MOST_OWNER = 13, PER_PHONE = 6 };
#endif

static lr_serve web;
static TaskHandle_t httpd_handle;

#if defined(LR_PIN_CARD_CS) || defined(CONFIG_LR_EMULATOR)
static QueueHandle_t card_jobs;
static void download_task(void *unused) {
    (void)unused;
    lr_card_job *job;
    for (;;) {
        if (xQueueReceive(card_jobs, &job, portMAX_DELAY) == pdTRUE) lr_serve_read(job);
    }
}
static void queue_card_read(lr_card_job *job) { xQueueSend(card_jobs, &job, portMAX_DELAY); }
#else
static void queue_card_read(lr_card_job *job) { lr_serve_read(job); }   /* saves worker stack on 4 MiB boards without a card slot */
#endif

static uint32_t clock_ms(void) { return (uint32_t)(esp_timer_get_time() / 1000); }
static bool roomy(void) {
    return heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT) >= 28 * 1024
        && heap_caps_get_largest_free_block(MALLOC_CAP_8BIT) >= 16 * 1024;
}
static void httpd_task(void *unused) {
    (void)unused;
    for (;;) lr_serve_round(&web, 50);
}

int lr_server_downloads(void) { return lr_serve_downloads(&web); }
void lr_server_tidy(void) { }                                /* lr_serve_round watches every connection clock directly */

void lr_server_open(void) {
    const lr_serve_setup setup = {
        .app = &lr_mini,
        .lock = lr_lock,
        .unlock = lr_unlock,
        .ms = clock_ms,
        .roomy = roomy,
        .after = lr_after_answer,
        .read_card = queue_card_read,
        .most = { MOST_GUEST, MOST_OWNER },
        .most_per_phone = PER_PHONE,
    };
    lr_serve_open(&web, &setup);
#if defined(LR_PIN_CARD_CS) || defined(CONFIG_LR_EMULATOR)
    card_jobs = xQueueCreate(LR_DOWNLOADS, sizeof(lr_card_job *));
    xTaskCreate(download_task, "download", 5120, NULL, 4, NULL);
#endif
}

bool lr_server_start(lr_net net, uint16_t port) {
    lr_server_stop(net);
    int fd = socket(AF_INET, SOCK_STREAM, 0), one = 1;
    if (fd < 0) return false;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in at = { .sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(INADDR_ANY) };
    if (bind(fd, (struct sockaddr *)&at, sizeof at) || listen(fd, 12) || fcntl(fd, F_SETFL, O_NONBLOCK) < 0) {
        close(fd);
        return false;
    }
    if (!httpd_handle && xTaskCreate(httpd_task, "httpd", 10240, NULL, 5, &httpd_handle) != pdPASS) {
        httpd_handle = NULL;
        close(fd);
        return false;                                        /* no memory: the caller tries again */
    }
    lr_serve_listen(&web, net, fd);
    return true;
}

void lr_server_stop(lr_net net) {
    if (!lr_serve_is_open(&web, net)) return;
    lr_serve_stop(&web, net);
    while (lr_serve_is_open(&web, net)) vTaskDelay(pdMS_TO_TICKS(20));
}
