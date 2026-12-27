/* Host only. Link the real Semtech driver against a fake SPI bus. */
#ifdef ESP_PLATFORM
#error Host tests only
#endif
#define main chat_trial
#include "chat-test.c"
#undef main
#define LR_V3_CHANNEL_HZ 915000000
#define ESP_OK 0
#define SPI3_HOST 0
#define SPI_DMA_CH_AUTO 0
#define GPIO_MODE_INPUT 0
#define GPIO_MODE_OUTPUT 1
typedef int spi_device_handle_t;
typedef struct {int mosi_io_num,miso_io_num,sclk_io_num,quadwp_io_num,quadhd_io_num;} spi_bus_config_t;
typedef struct {int clock_speed_hz,spics_io_num,queue_size;} spi_device_interface_config_t;
typedef struct {size_t length;uint8_t *tx_buffer,*rx_buffer;} spi_transaction_t;
#define spi_bus_initialize(h,b,m) ((b)->mosi_io_num==10?0:-1)
#define spi_bus_add_device(h,d,s) ((*(s)=(d)->spics_io_num),0)
#define gpio_get_level(x) 0
static int gpio_set_direction(int x,int y){(void)x;(void)y;return 0;}
#define gpio_set_level(x,y) ((void)0)
#define vTaskDelay(x) ((void)0)
static int64_t clock_us;
static int64_t esp_timer_get_time(void){return clock_us;}
static unsigned irq,tx_count,rx_count;
static size_t length;
static uint8_t fifo[152];
static int spi_device_transmit(int handle,spi_transaction_t *t){
    assert(handle==8);
    uint8_t *p=t->tx_buffer,*r=t->rx_buffer;
    size_t n=t->length/8;
    memset(r,0,n);
    switch(*p){
        case 0xc0:r[1]=0x24;break;
        case 0x12:r[2]=irq>>8;r[3]=irq&255;break;
        case 0x02:irq=0;break;
        case 0x0e:length=n-2;assert(length<=sizeof fifo);memcpy(fifo,p+2,length);break;
        case 0x1e:assert(length==n-3);memcpy(r+3,fifo,length);break;
        case 0x13:r[2]=length;break;
        case 0x83:tx_count++;break;
        case 0x82:rx_count++;break;
    }
    return 0;
}
#include <lr_sx.h>
int main(void){
    lr_chat a={.origin={1},.medium=CHAT_LORA},b={.origin={2},.medium=CHAT_LORA};
    uint8_t id[8]={1,1},parent[8]={0},reply[8]={2,2};
    assert(sx_probe() && !tx_count && !rx_count);
    assert(sx_tick(&a,1)&&rx_count==1);
    assert(chat_add(&a,2,id,parent,(uint8_t*)"Ready",5,0));
    assert(sx_tick(&a,2)&&tx_count==1&&sx_transmitting);
    irq=SX126X_IRQ_TX_DONE;
    assert(sx_tick(&a,3)&&!sx_transmitting);
    irq=SX126X_IRQ_RX_DONE|SX126X_IRQ_CRC_ERROR;
    assert(sx_tick(&b,4)&&!b.count);
    irq=SX126X_IRQ_RX_DONE;
    assert(sx_tick(&b,5)&&b.count==1&&!strcmp(b.lines[0].text,"Ready"));
    assert(chat_add(&b,6,reply,id,(uint8_t*)"OK",2,0));
    assert(sx_tick(&b,6)&&tx_count==2);
    clock_us+=3000000;
    assert(sx_tick(&b,9)&&!sx_transmitting);
    irq=SX126X_IRQ_RX_DONE;
    assert(sx_tick(&a,10)&&a.count==2&&!memcmp(a.lines[1].parent,id,8));
    a.medium=CHAT_WIFI;
    assert(sx_tick(&a,11)&&!sx_running&&tx_count==2);
    puts("PASS virtual SPI, standby, RX, TX, CRC rejection, reply, timeout, stop");
}

