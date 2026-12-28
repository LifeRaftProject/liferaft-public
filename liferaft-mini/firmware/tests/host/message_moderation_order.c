/* Synthetic host regression for known moderation ancestry. The real
   lr_messages.c and lr_base.c are linked; record operations are an in-memory
   success/failure fixture, not a physical flash simulator. */
#include "lr_messages.h"
#include "lr_config.h"
#include <stdio.h>
#include <string.h>

typedef struct { bool present[LR_MESSAGES]; int fail; unsigned deletes[LR_MESSAGES], writes[LR_MESSAGES]; } fixture;
static uint32_t uptime(void *ctx) { (void)ctx; return 100; }
static bool save(void *ctx, const char *key, const void *data, size_t len) {
    fixture *f=ctx; unsigned at; char trailing;
    if (sscanf(key,"msg%u%c",&at,&trailing)!=1 || at>=LR_MESSAGES || !!data != !!len) return false;
    if (len) f->writes[at]++; else f->deletes[at]++;
    if ((int)at==f->fail) return false;
    f->present[at]=!!len; return true;
}
bool lr_record_write(const lr_platform *p, const char *key, uint32_t kind, const void *data, size_t len) {
    (void)kind; return p->save(p->ctx,key,data,len);
}
int lr_record_read(const lr_platform *p, const char *key, uint32_t kind, void *out, size_t cap) {
    (void)p; (void)key; (void)kind; (void)out; (void)cap; return -1;
}
#define CHECK(condition,message) do { if (!(condition)) { fprintf(stderr,"%s\n",message); return 1; } } while(0)
static void setup(lr_messages *m, lr_platform *p, fixture *f, uint8_t state) {
    memset(m,0,sizeof *m); memset(f,0,sizeof *f);
    *p=(lr_platform){.ctx=f,.save=save,.uptime=uptime};
    m->p=p; m->rules=(lr_message_rules){.mode=LR_BOARD_OPEN,.hours=1,.letters=280};
    m->next=1000; m->all=(lr_bucket){0,100,20};
    m->heads[0]=(lr_message_head){.seq=10,.posted=100,.state=state};
    m->heads[1]=(lr_message_head){.seq=11,.posted=3700,.parent=10,.state=LR_MSG_VISIBLE};
    f->present[0]=f->present[1]=true; f->fail=-1;
}
static void full(lr_messages *m, fixture *f, uint8_t state) {
    for(int i=2;i<LR_MESSAGES;i++){m->heads[i]=(lr_message_head){.seq=10u+(uint32_t)i,.posted=3700,.state=state}; f->present[i]=true;}
}
static lr_post_result post(lr_messages *m,uint32_t now,uint32_t *seq) {
    uint32_t wait=0; return lr_messages_post(m,501,now,0,0,"Test","Synthetic new message",seq,&wait);
}
static int expiry(void) {
    for(uint8_t state=LR_MSG_WAITING;state<=LR_MSG_HIDDEN;state++){
        lr_messages m; lr_platform p; fixture f; setup(&m,&p,&f,state);
        CHECK(!lr_messages_shown(&m,1,3701,false),"reply starts moderated");
        f.fail=1;
        CHECK(!lr_messages_tidy(&m,3701),"expiry must retain parent if child deletion fails");
        CHECK(f.present[0]&&f.present[1]&&!lr_messages_shown(&m,1,3701,false),"expiry failure leaves reply hidden");
        CHECK(f.deletes[0]==0&&f.deletes[1]==1,"no parent delete or repeat after failure");
        f.fail=-1;
        CHECK(lr_messages_tidy(&m,3701)&&!f.present[0]&&!f.present[1],"expiry retry deletes thread leaf-first");
    }
    puts("Moderated expiry stays fail-closed"); return 0;
}
static int capacity(void) {
    for(uint8_t state=LR_MSG_WAITING;state<=LR_MSG_HIDDEN;state++){
        lr_messages m; lr_platform p; fixture f; setup(&m,&p,&f,state); full(&m,&f,LR_MSG_VISIBLE);
        uint32_t seq=0; f.fail=1;
        CHECK(post(&m,3701,&seq)==LR_POST_NOT_STORED,"eviction must retain moderated parent when deletion fails");
        CHECK(f.present[0]&&f.present[1]&&m.heads[0].seq==10&&!lr_messages_shown(&m,1,3701,false),"failed eviction leaves reply moderated");
        CHECK(f.writes[0]==0&&f.deletes[0]==0&&f.deletes[1]==1,"no overwrite or retry");
        f.fail=-1;
        CHECK(post(&m,3701,&seq)==LR_POSTED&&seq==1000&&m.heads[0].seq==1000&&!f.present[1],"retry removes descendants before replacing moderated parent");
    }
    puts("Moderated eviction stays fail-closed"); return 0;
}
static int nested(void) {
    lr_messages m; lr_platform p; fixture f; setup(&m,&p,&f,LR_MSG_HIDDEN);
    m.heads[1].state=LR_MSG_HIDDEN;
    m.heads[2]=(lr_message_head){.seq=12,.posted=3700,.parent=11,.state=LR_MSG_VISIBLE}; f.present[2]=true;
    f.fail=2;
    CHECK(!lr_messages_remove(&m,0),"nested removal must retain ancestors if leaf fails");
    CHECK(f.present[0]&&f.present[1]&&f.present[2]&&!lr_messages_shown(&m,2,3701,false),"nested leaf remains moderated");
    CHECK(f.deletes[0]==0&&f.deletes[1]==0&&f.deletes[2]==1,"no ancestor delete or repeated leaf failure");
    f.fail=-1;
    CHECK(lr_messages_remove(&m,0)&&!f.present[0]&&!f.present[1]&&!f.present[2],"nested retry removes entire thread");
    puts("Nested explicit deletion is leaf-first"); return 0;
}
static int ancestry(void) {
    lr_messages m; lr_platform p; fixture f; setup(&m,&p,&f,LR_MSG_HIDDEN);
    m.heads[2]=(lr_message_head){.seq=12,.posted=3700,.parent=11,.state=LR_MSG_VISIBLE}; f.present[2]=true;
    CHECK(!lr_messages_shown(&m,2,3701,false),"known hidden grandparent must suppress visible grandchild");
    CHECK(lr_messages_shown(&m,2,3701,true),"owner can still see unexpired grandchild");
    m.heads[0].state=LR_MSG_VISIBLE; m.heads[0].parent=11;
    CHECK(!lr_messages_shown(&m,2,3701,false),"cycle must not expose descendant");
    CHECK(!lr_messages_remove(&m,0)&&f.present[0]&&f.present[1],"cannot split damaged cycle");
    puts("Known moderation ancestry stays private"); return 0;
}
static int ordinary(void) {
    lr_messages m; lr_platform p; fixture f; setup(&m,&p,&f,LR_MSG_VISIBLE);
    CHECK(lr_messages_tidy(&m,3701)&&!f.present[0]&&f.present[1]&&lr_messages_shown(&m,1,3701,false),"ordinary visible older-message reply preserved after expiry");
    setup(&m,&p,&f,LR_MSG_VISIBLE); full(&m,&f,LR_MSG_VISIBLE); uint32_t seq=0;
    CHECK(post(&m,3701,&seq)==LR_POSTED&&m.heads[0].seq==1000&&f.present[1]&&lr_messages_shown(&m,1,3701,false),"ordinary visible older-message reply preserved after eviction");
    puts("Ordinary older-message semantics unchanged"); return 0;
}
#ifdef LR_TEST_ADMIN
static int admin(void) {
    lr_messages m; lr_platform p; fixture f; setup(&m,&p,&f,LR_MSG_HIDDEN); m.heads[0].posted=3700; full(&m,&f,LR_MSG_VISIBLE);
    uint32_t seq=0;
    CHECK(lr_messages_post_admin(&m,3701,10,0,"Owner","Synthetic reply",&seq)==LR_POSTED,"Admin reply fits alternate slot");
    int at=lr_messages_find(&m,seq);
    CHECK(m.heads[0].seq==10&&at>=0&&!lr_messages_shown(&m,at,3701,false),"Admin reply cannot evict its moderated parent");
    setup(&m,&p,&f,LR_MSG_WAITING); m.heads[0].posted=3700; m.heads[1].state=LR_MSG_WAITING; full(&m,&f,LR_MSG_WAITING);
    CHECK(lr_messages_post_admin(&m,3701,10,0,"Owner","Synthetic reply",&seq)==LR_POSTED,"Admin reply fits alternate waiting slot");
    at=lr_messages_find(&m,seq);
    CHECK(m.heads[0].seq==10&&at>=0&&!lr_messages_shown(&m,at,3701,false),"Admin waiting reply remains moderated");
    setup(&m,&p,&f,LR_MSG_HIDDEN); m.heads[0].posted=3700; full(&m,&f,LR_MSG_VISIBLE);
    m.heads[1].state=LR_MSG_HIDDEN; m.heads[2].parent=11;
    CHECK(lr_messages_post_admin(&m,3701,12,0,"Owner","Synthetic nested reply",&seq)==LR_POSTED,"Admin nested reply fits alternate slot");
    at=lr_messages_find(&m,seq);
    CHECK(m.heads[0].seq==10&&m.heads[1].seq==11&&at>=0&&!lr_messages_shown(&m,at,3701,false),"Admin reply cannot evict moderated ancestor of normalized parent");
    puts("Admin reply cannot evict its moderated ancestry"); return 0;
}
#endif
int main(int argc,char **argv) {
    if(argc!=2)return 2;
    if(!strcmp(argv[1],"expiry"))return expiry();
    if(!strcmp(argv[1],"capacity"))return capacity();
    if(!strcmp(argv[1],"nested"))return nested();
    if(!strcmp(argv[1],"ancestry"))return ancestry();
    if(!strcmp(argv[1],"ordinary"))return ordinary();
#ifdef LR_TEST_ADMIN
    if(!strcmp(argv[1],"admin"))return admin();
#endif
    return 2;
}
