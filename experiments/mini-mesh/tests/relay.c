#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
extern unsigned char *SHA256(const unsigned char *, size_t, unsigned char *);
static void lr_sha_of(const void *data, size_t size, uint8_t out[32]) { assert(SHA256(data, size, out)); }
#include "lr_mesh.h"

static lr_mesh_guides a,b,c;
static unsigned seq;
static uint8_t frame[LR_FRAME];
static size_t send_one(lr_mesh_guides *src,unsigned now,char kind) {
    seq++;
    size_t n=lr_guide_send(src,now,(uint8_t*)&seq,frame);
    assert(n && frame[4]==kind && frame[5]==3);
    return n;
}
static void via_b(lr_mesh_guides *dest,unsigned now,size_t n) {
    assert(lr_guide_receive(&b,now,frame,n)==n && frame[5]==2);
    assert(!lr_guide_receive(&b,now,frame,n));
    assert(lr_guide_receive(dest,now,frame,n)==n && frame[5]==1);
    assert(!lr_guide_receive(&b,now,frame,n));
}
int main(void) {
    for (int i=0;i<3;i++) {
        lr_mesh_guide *o=&a.outgoing[i];
        sprintf(o->title,"Title %d",i);
        sprintf(o->text,"Title %d\n",i);
        for (int j=0;j<4;j++) strcat(o->text,"Each line contains a short practice note. Check the time at the meeting point.\n");
        o->length=strlen(o->text);
        lr_sha_of(o->text,o->length,o->digest);
        via_b(&c,4+i*4,send_one(&a,4+i*4,'A'));
        assert(!lr_guide_ready(&c.incoming[i]));
    }
    assert(!lr_guide_send(&c,14,(uint8_t*)&seq,frame));
    c.incoming[1].requested=true;
    via_b(&a,15,send_one(&c,15,'R'));
    via_b(&c,15,send_one(&a,15,'D'));
    send_one(&a,15,'D');
    via_b(&c,15,send_one(&a,15,'D'));
    size_t n=send_one(&c,20,'R');
    assert(frame[6]==2);
    via_b(&a,20,n);
    n=send_one(&a,20,'D');
    frame[n-1]^=1;
    via_b(&c,20,n);
    assert(!c.completed && !c.incoming[1].parts);
    via_b(&a,25,send_one(&c,25,'R'));
    for (int j=0;j<3;j++) via_b(&c,25,send_one(&a,25,'D'));
    assert(c.completed==1 && !strcmp(c.incoming[1].text,a.outgoing[1].text));
    assert(!b.completed && !c.incoming[1].approved);
    n=send_one(&a,30,'A');
    frame[5]=1;
    assert(!lr_guide_receive(&b,30,frame,n));
    lr_guide_age(&c,925);
    assert(!c.incoming[1].length);
    puts("PASS A-B-C catalog, selective pull, duplicate, loss, retry mask, corruption, relay, TTL, expiry");
    return 0;
}


