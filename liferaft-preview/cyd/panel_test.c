#include "navigation.h"
#ifdef __wasm__
#include <stddef.h>
/* Freestanding host test, no WASI imports. */
void *memset(void *ptr,int value,size_t n){
    volatile unsigned char *p=ptr;
    while(n--)*p++=(unsigned char)value;
    return ptr;
}
#define assert(x) do { if (!(x)) return __LINE__; } while (0)
#define puts(x) ((void)0)
#else
#include <assert.h>
#include <stdio.h>
#endif
#ifdef __wasm__
__attribute__((export_name("check"))) int check(void){
#else
int main(void){
#endif
    Point p={0};
    assert(CYD_FRAME_BYTES==76800);
    assert(!point(reference,300,250,399,&p));
    assert(!point((Calibration){300,300,250,3800},400,250,500,&p));
    for(int x=0;x<2;x++)for(int y=0;y<2;y++){
        assert(point(reference,x?3650:300,y?3800:250,400,&p));
        assert(p.x==(y?0:319)&&p.y==(x?0:239));
    }
    assert(point(reference,1975,2025,500,&p)&&p.x==160&&p.y==120);
    View v={.page=HOME,.wifi=true};
    int areas[LANG+1]={0};
    for(int i=0;i<320;i++)for(int j=0;j<240;j++)areas[target(v,(Point){i,j})]++;
    for(int i=WIFI;i<=POWER;i++)assert(areas[i]==96*58);
    assert(areas[OPEN]==150*44&&areas[LANG]==150*44);
    assert(!target(v,(Point){102,30})&&!target(v,(Point){10,206}));
    Gesture g={0};Point a={8,31},b={125,31};
    for(int i=0;i<40;i++)assert(!gesture(&g,v,a,true,false));
    assert(gesture(&g,v,a,false,false)==WIFI);
    assert(!gesture(&g,v,a,false,false));
    gesture(&g,v,a,true,false);gesture(&g,v,b,true,false);
    assert(!gesture(&g,v,a,false,false));
    gesture(&g,v,a,true,true);assert(!gesture(&g,v,a,false,false));
    gesture(&g,v,a,true,false);v.generation++;assert(!gesture(&g,v,a,false,false));
    v.wifi=false;assert(!target(v,a)&&target(v,b)==AID&&!target(v,(Point){7,160}));
    v.page=JOIN;assert(!guest_code_allowed(v));v.wifi=true;assert(!guest_code_allowed(v));
    v.sharing=true;assert(guest_code_allowed(v));
    v.page=TOPICS;v.last=true;v.rows=1;
    assert(!target(v,(Point){10,90})&&target(v,(Point){170,202})==FIRST_PAGE);
    v.first=true;assert(!target(v,(Point){170,202}));
    v.page=GUIDE;assert(target(v,(Point){10,201})==LIST&&target(v,(Point){230,201})==DONE);
    v.page=NOTICE;assert(target(v,(Point){230,201})==GO_HOME);
    Navigation nav={0};
    PublicSnapshot s={.revision=1,.wifi=true,.allow_join_code=true};
    #define tap(x,y) (press(&nav,&s,(Point){x,y},true),press(&nav,&s,(Point){x,y},false))
    assert(tap(10,40)==NONE);
    s.ready=true;
    s.group[3]=(Topics){.count=4,.item={{1,1},{2,1},{3,1},{4,3}}};
    s.count=2;
    s.notices[0]=(PublicNotice){{8,1},false,0};
    s.notices[1]=(PublicNotice){{9,2},true,50};
    assert(tap(10,40)==WIFI&&guest_code_allowed(nav.view));
    assert(tap(205,155)==OPEN&&nav.view.page==PORTAL);
    s.wifi=false;
    assert(refresh(&nav,&s)&&nav.view.page==HOME&&!guest_code_allowed(nav.view));
    assert(tap(10,40)==NONE&&tap(20,166)==NONE);
    assert(tap(220,100)==POWER&&nav.view.rows==3);
    assert(tap(180,200)==NEXT&&nav.view.rows==1);
    assert(tap(20,100)==NONE);
    assert(tap(20,40)==FIRST&&nav.index==3);
    assert(tap(225,205)==NEXT&&nav.part==1);
    assert(tap(25,205)==BACK&&nav.part==0);
    assert(tap(25,205)==LIST&&nav.offset==3);
    assert(tap(25,45)==FIRST&&tap(225,205)==NEXT&&tap(225,205)==NEXT);
    assert(tap(225,205)==DONE&&nav.offset==3&&nav.view.page==TOPICS);
    assert(tap(180,205)==FIRST_PAGE&&nav.offset==0);
    assert(tap(20,205)==GO_HOME);
    assert(tap(15,110)==NEWS&&nav.notice_id==8&&!nav.clock_known);
    s.clock_known=true;s.now=49;
    assert(refresh(&nav,&s)&&nav.notice_id==9&&tap(225,205)==NEXT);
    s.now=50;
    assert(refresh(&nav,&s)&&nav.notice_id==8&&nav.part==0);
    assert(tap(25,205)==GO_HOME);
    assert(tap(180,165)==LANG&&tap(180,110)==SPANISH&&nav.spanish);
    idle(&nav,&s);
    assert(nav.dimmed&&!nav.spanish&&nav.view.page==HOME);
    assert(tap(120,40)==NONE&&!nav.dimmed);
    assert(tap(120,40)==AID&&nav.view.rows==0);
    assert(tap(20,205)==GO_HOME);
    s.wifi=true;
    assert(tap(20,40)==WIFI);
    press(&nav,&s,(Point){200,150},true);
    s.allow_join_code=false;
    assert(press(&nav,&s,(Point){200,150},false)==NONE&&nav.view.page==HOME);
    assert(tap(20,40)==WIFI&&!guest_code_allowed(nav.view));
    s.revision++;s.ready=false;
    assert(refresh(&nav,&s)&&!nav.notice_id&&!nav.view.wifi&&nav.view.page==HOME);
    /* Every list length, with and without guest Wi-Fi, including shared guide IDs. */
    static const Action routes[]={AID,WATER,LISTS,POWER};
    const Point tile[]={{110+5,31},{219,31},{114,95},{219,95}};
    s.ready=true;
    for(unsigned wifi=0;wifi<2;wifi++)for(unsigned group=0;group<CYD_GROUPS;group++){
        for(unsigned count=1;count<=CYD_MAX_GUIDES;count++){
            s.revision++;s.wifi=wifi;
            s.group[group].count=(uint8_t)count;
            for(unsigned i=0;i<count;i++)s.group[group].item[i]=(Entry){(uint16_t)(1+i),2};
            assert(tap(tile[group].x,tile[group].y)==routes[group]);
            assert(nav.group==group);
            for(unsigned i=0;i<count;i++){
                if(i&&i%3==0)assert(tap(210,205)==NEXT);
                unsigned y=40+51*(i%3);
                assert(tap(17,y)==FIRST+i%3&&nav.index==i&&nav.part==0);
                assert(tap(225,205)==NEXT&&tap(20,205)==BACK);
                assert(tap(20,205)==LIST&&nav.group==group&&nav.offset==i-i%3);
                assert(tap(17,y)==FIRST+i%3&&tap(225,205)==NEXT&&tap(225,205)==DONE);
                assert(nav.view.page==TOPICS&&nav.group==group&&nav.offset==i-i%3);
            }
            assert(tap(210,205)==(count>3?FIRST_PAGE:NONE));
            assert(nav.offset==0&&tap(20,205)==GO_HOME);
        }
    }
    puts("CYD input, navigation and public snapshot policy passed");
    return 0;
}
