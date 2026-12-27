/* Test the same radio-independent protocol used by the boards. */
#define main basic_relay_test
#include "relay.c"
#undef main

static lr_mesh_guides d;
static void through_two_relays(lr_mesh_guides *to,int t,size_t n) {
    lr_mesh_guides *first=to==&a?&c:&b;
    lr_mesh_guides *second=to==&a?&b:&c;
    assert(lr_guide_receive(first,t,frame,n)==n);
    assert(lr_guide_receive(second,t,frame,n)==n);
    assert(frame[5]==1 && !lr_guide_receive(to,t,frame,n));
    assert(!frame[5]);
}
int main(void) {
    for (int i=0;i<3;i++) {
        lr_mesh_guide *o=&a.outgoing[i];
        sprintf(o->title,"Route %d",i);
        sprintf(o->text,"Route %d\n",i);
        for (unsigned j=strlen(o->text);j<480;j++) o->text[j]=j%150?'x':'\n';
        assert(lr_guide_valid(o->text,480));
        o->length=480;
        lr_sha_of(o->text,480,o->digest);
        through_two_relays(&d,4+i*4,send_one(&a,4+i*4,'A'));
    }
    for (int i=0;i<3;i++) d.incoming[i].requested=true;
    for (int i=0;i<3;i++){
        through_two_relays(&a,15,send_one(&d,15,'R'));
        uint8_t queued[4][LR_FRAME];
        size_t lengths[4];
        for(int j=0;j<4;j++){
            lengths[j]=send_one(&a,15,'D');
            memcpy(queued[j],frame,lengths[j]);
        }
        for(int j=3;j>=0;j--){
            memcpy(frame,queued[j],lengths[j]);
            through_two_relays(&d,16,lengths[j]);
        }
        assert(!memcmp(a.outgoing[i].text,d.incoming[i].text,480));
    }
    assert(d.completed==3 && !b.completed && !c.completed);
    assert(!b.incoming[0].parts && !c.incoming[0].parts);
    assert(!lr_guide_send(&d,20,(uint8_t*)&seq,frame));
    b.incoming[0].requested=true;
    for(int i=0;i<6;i++)send_one(&b,20+i*5,'R');
    assert(!lr_guide_send(&b,50,(uint8_t*)&seq,frame));
    assert(b.requests==6);
    for(unsigned i=0;i<100000;i++){
        size_t n=send_one(&a,60+4*(i%800),'A');
        unsigned index=i%LR_FRAME;
        frame[index]^=(uint8_t)(i/11);
        if(i&1)n=i%(LR_FRAME+2);
        lr_guide_receive(&b,i,frame,n);
    }
    puts("PASS three links, two relays, three 480-byte files in reverse chunk order, retry cap, 100000 frame mutations");
    return 0;
}
