#include "panel.h"
#ifdef __wasm__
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
    puts("CYD logical input passed including all 76800 home pixels");
    return 0;
}
