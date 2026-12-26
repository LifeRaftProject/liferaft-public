/* One Wi-Fi network at a time: the guests' or the owner's. Nothing is ever passed on to another network. */
#include "lr_main.h"
#include <errno.h>
#include <string.h>
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lr_board.h"
#include "lr_dns.h"
#include "lr_guests.h"
#include "lwip/sockets.h"
#include "nvs_flash.h"
#ifdef CONFIG_LR_EMULATOR
#include "esp_eth.h"
#endif

static const uint8_t ADDRESS[4] = { LR_ADDRESS_BYTES };
static lr_run running;
static volatile bool up, names;
static lr_guests guests;
static portMUX_TYPE guests_lock = portMUX_INITIALIZER_UNLOCKED;
lr_run lr_network_running(void) { return running; }
bool lr_network_hotspot_up(void) { return up; }

static void names_task(void *unused) {
    (void)unused;
    static uint8_t in[512], out[600];
    for (;;) {
        int s = socket(AF_INET, SOCK_DGRAM, 0);
        struct sockaddr_in at = { .sin_family = AF_INET, .sin_port = htons(53), .sin_addr.s_addr = htonl(INADDR_ANY) }, from;
        if (s < 0 || bind(s, (struct sockaddr *)&at, sizeof at)) { if (s >= 0) close(s); vTaskDelay(pdMS_TO_TICKS(1000)); continue; }
        names = true;
        for (;;) {
            socklen_t size = sizeof from;
            int n = recvfrom(s, in, sizeof in, 0, (struct sockaddr *)&from, &size);
            if (n < 0) { if (errno == EINTR) continue; break; }
            size_t answer = lr_dns_answer(in, (size_t)n, ADDRESS, out, sizeof out);
            if (answer) sendto(s, out, answer, 0, (struct sockaddr *)&from, size);
        }
        names = false;
        close(s);
    }
}
bool lr_network_names_work(void) {
    static const uint8_t question[] = { 1, 2, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 8, 'l', 'i', 'f', 'e', 'r', 'a', 'f', 't', 0, 0, 1, 0, 1 };
    uint8_t answer[64];
    int s = names ? socket(AF_INET, SOCK_DGRAM, 0) : -1;
    if (s < 0) return false;
    struct timeval limit = { .tv_sec = 1 };
    struct sockaddr_in to = { .sin_family = AF_INET, .sin_port = htons(53), .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &limit, sizeof limit);
    sendto(s, question, sizeof question, 0, (struct sockaddr *)&to, sizeof to);
    int n = recv(s, answer, sizeof answer, 0);
    close(s);
    return n == sizeof question + 16 && !memcmp(answer + n - 4, ADDRESS, 4);
}

#ifdef CONFIG_LR_EMULATOR
/* A pretend cable. Guests on port 80 all the time, the owner on port 81 while the owner's network would be open. */
void lr_network_open(void) {
    esp_netif_init();
    esp_event_loop_create_default();
    esp_netif_config_t config = ESP_NETIF_DEFAULT_ETH();
    esp_netif_t *net = esp_netif_new(&config);
    eth_mac_config_t m = ETH_MAC_DEFAULT_CONFIG();
    eth_phy_config_t p = ETH_PHY_DEFAULT_CONFIG();
    p.autonego_timeout_ms = 100;
    esp_eth_config_t e = ETH_DEFAULT_CONFIG(esp_eth_mac_new_openeth(&m), esp_eth_phy_new_dp83848(&p));
    esp_eth_handle_t h = NULL;
    ESP_ERROR_CHECK(esp_eth_driver_install(&e, &h));
    ESP_ERROR_CHECK(esp_netif_attach(net, esp_eth_new_netif_glue(h)));
    ESP_ERROR_CHECK(esp_eth_start(h));
    xTaskCreate(names_task, "names", 4096, NULL, 5, NULL);
    lr_server_start(LR_NET_GUEST, 80);
}
void lr_network_run(lr_run run) {
    if (run == running) return;
    if (run == LR_RUN_OWNER) lr_server_start(LR_NET_OWNER, 81); else if (running == LR_RUN_OWNER) lr_server_stop(LR_NET_OWNER);
    running = run;
}
void lr_network_quiet(bool quiet) { (void)quiet; }
void lr_network_guests(uint32_t now, uint32_t seconds, int most) { (void)now; (void)seconds; (void)most; (void)guests; (void)guests_lock; }
#else
static bool quiet_now;
static uint32_t now(void) { return lr_mini.p->uptime(NULL); }
static void on_wifi(void *unused, esp_event_base_t base, int32_t id, void *data) {
    (void)unused; (void)base;
    if (id == WIFI_EVENT_AP_START) up = true;
    if (id == WIFI_EVENT_AP_STOP) up = false;
    if (running != LR_RUN_GUEST) return;
    if (id == WIFI_EVENT_AP_STACONNECTED) {
        wifi_event_ap_staconnected_t *e = data;
        portENTER_CRITICAL(&guests_lock);
        lr_guest_answer a = lr_guests_join(&guests, e->mac, now());
        portEXIT_CRITICAL(&guests_lock);
        if (a == LR_SEND_AWAY) esp_wifi_deauth_sta(e->aid);
    } else if (id == WIFI_EVENT_AP_STADISCONNECTED) {
        wifi_event_ap_stadisconnected_t *e = data;
        portENTER_CRITICAL(&guests_lock);
        lr_guests_leave(&guests, e->mac);
        portEXIT_CRITICAL(&guests_lock);
    }
}
void lr_network_open(void) {
    nvs_flash_init();                                            /* the radio's own calibration; holds nothing of ours */
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_t *net = esp_netif_create_default_wifi_ap();
    esp_netif_ip_info_t ip = { 0 };
    IP4_ADDR(&ip.ip, ADDRESS[0], ADDRESS[1], ADDRESS[2], ADDRESS[3]);
    ip.gw = ip.ip;
    IP4_ADDR(&ip.netmask, 255, 255, 255, 0);
    esp_netif_dhcps_stop(net);
    ESP_ERROR_CHECK(esp_netif_set_ip_info(net, &ip));
    esp_netif_dhcps_start(net);
    wifi_init_config_t c = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&c));
    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));     /* names and passwords stay in our own settings only */
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_wifi, NULL));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_AP));
    xTaskCreate(names_task, "names", 4096, NULL, 5, NULL);
}
static bool start(lr_run run) {
    wifi_config_t w = { 0 };
    lr_lock();
    const lr_config *c = &lr_mini.store.config;
    bool owner = run == LR_RUN_OWNER, open = !owner && c->hotspot.open;
    const char *name = owner ? c->owner_ssid : c->hotspot.ssid;
    w.ap.ssid_len = strlen(name);
    memcpy(w.ap.ssid, name, w.ap.ssid_len);
    if (!open) strncpy((char *)w.ap.password, owner ? c->owner_password : c->hotspot.password, sizeof w.ap.password);
    w.ap.channel = c->hotspot.channel;
    w.ap.max_connection = owner ? 2 : c->hotspot.max_guests;
    lr_unlock();
    w.ap.authmode = open ? WIFI_AUTH_OPEN : WIFI_AUTH_WPA2_WPA3_PSK;
    w.ap.sae_pwe_h2e = WPA3_SAE_PWE_BOTH;
    w.ap.pmf_cfg.capable = !open;
    w.ap.beacon_interval = 100;
    bool ok = esp_wifi_set_config(WIFI_IF_AP, &w) == ESP_OK && esp_wifi_start() == ESP_OK;
    lr_wipe(&w, sizeof w);
    return ok;
}
void lr_network_run(lr_run run) {
    if (run == running) return;
    if (running != LR_RUN_NOTHING) { lr_server_stop(running == LR_RUN_OWNER ? LR_NET_OWNER : LR_NET_GUEST); esp_wifi_stop(); }
    running = run;
    quiet_now = false;                                           /* every start begins with full power */
    portENTER_CRITICAL(&guests_lock);
    memset(&guests, 0, sizeof guests);
    portEXIT_CRITICAL(&guests_lock);
    if (run == LR_RUN_NOTHING) return;
    if (!start(run) || !lr_server_start(run == LR_RUN_OWNER ? LR_NET_OWNER : LR_NET_GUEST, 80)) { esp_wifi_stop(); running = LR_RUN_NOTHING; }   /* tried again by the main loop */
}
void lr_network_quiet(bool quiet) {
    if (running == LR_RUN_NOTHING || quiet == quiet_now) return;
    if (esp_wifi_set_max_tx_power(quiet ? 44 : 80) == ESP_OK) quiet_now = quiet;     /* quarters of a dBm: 11 or 20 */
}
void lr_network_guests(uint32_t t, uint32_t seconds, int most) {
    uint8_t mac[6];
    uint16_t aid;
    for (;;) {
        portENTER_CRITICAL(&guests_lock);
        bool over = running == LR_RUN_GUEST && lr_guests_over(&guests, t, seconds, most, mac);
        portEXIT_CRITICAL(&guests_lock);
        if (!over) return;
        if (esp_wifi_ap_get_sta_aid(mac, &aid) == ESP_OK && aid) esp_wifi_deauth_sta(aid);
    }
}
#endif
