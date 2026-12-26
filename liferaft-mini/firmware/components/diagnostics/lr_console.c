#include "lr_console.h"
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "sdkconfig.h"
#ifdef CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG
#include "driver/usb_serial_jtag.h"
void lr_console_open(void) { usb_serial_jtag_driver_config_t c = { .tx_buffer_size = 1024, .rx_buffer_size = 512 }; usb_serial_jtag_driver_install(&c); }
static int get(char *c) { return usb_serial_jtag_read_bytes(c, 1, pdMS_TO_TICKS(100)); }
static void put(const char *t, size_t n) { while (n) { int k = usb_serial_jtag_write_bytes(t, n > 256 ? 256 : n, pdMS_TO_TICKS(50)); if (k <= 0) return; t += k; n -= (size_t)k; } }
#else
#include "driver/uart.h"
void lr_console_open(void) { uart_driver_install(UART_NUM_0, 512, 2048, 0, NULL, 0); }
static int get(char *c) { return uart_read_bytes(UART_NUM_0, c, 1, pdMS_TO_TICKS(100)); }
static void put(const char *t, size_t n) { uart_write_bytes(UART_NUM_0, t, n); }
#endif
bool lr_console_line(char *out, size_t cap) {
    static char line[96];
    static size_t len;
    static bool too_long;
    char c;
    while (get(&c) == 1) {
        if (c != '\n' && c != '\r') { if (len + 1 < sizeof line) line[len++] = c; else too_long = true; continue; }
        bool use = len && !too_long && len < cap;
        if (use) { memcpy(out, line, len); out[len] = 0; }
        len = 0; too_long = false;
        if (use) return true;
    }
    return false;
}
void lr_console_write(const char *text) { put(text, strlen(text)); put("\r\n", 2); }
