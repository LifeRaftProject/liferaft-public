#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
extern unsigned char *SHA256(const unsigned char *,size_t,unsigned char *);
static void lr_sha_of(const void *d,size_t n,uint8_t out[32]){assert(SHA256(d,n,out));}
#include "lr_mesh.h"
static uint8_t buf[LR_FRAME];
static void trial(unsigned medium){
    lr_chat a={.origin={1},.medium=medium},b={.origin={2},.medium=medium},relay={.origin={3},.medium=medium},off={0};
    uint8_t id[8]={1,0,0,1},response[8]={2,0,0,2},parent[8]={0};
    const uint8_t text[]="Practice";
    assert(chat_add(&a,10,id,parent,text,8,0));
    assert(!chat_send(&a,3-medium,10,buf));
    size_t n=chat_send(&a,medium,10,buf);
    assert(n==40);
    assert(!chat_receive(&off,medium,10,buf,n)&&!off.count);
    assert(!chat_receive(&b,3-medium,10,buf,n)&&!b.count);
    buf[32]^=1;
    assert(!chat_receive(&b,medium,10,buf,n)&&!b.count);
    buf[32]^=1;
    assert(!chat_receive(&b,medium,10,buf,n-1)&&!b.count);
    if(medium==CHAT_WIFI)assert(chat_receive(&relay,medium,10,buf,n)==n);
    chat_receive(&b,medium,10,buf,n);
    assert(b.count==1 && b.lines[0].hops==(medium==CHAT_WIFI?2:1));
    assert(!strcmp(b.lines[0].text,"Practice"));
    buf[4]=1;
    assert(!chat_receive(&b,medium,11,buf,n)&&b.count==1);
    assert(chat_add(&b,11,response,id,text,8,0));
    n=chat_send(&b,medium,11,buf);
    chat_receive(&a,medium,11,buf,n);
    assert(a.count==2 && !memcmp(a.lines[1].parent,id,8));
    assert(!chat_active(&a,3600)&&!a.count);
    puts(medium==CHAT_WIFI?"PASS Wi-Fi relay":"PASS simulated LoRa direct");
}
int main(void){
    trial(CHAT_WIFI);trial(CHAT_LORA);
    return 0;
}
