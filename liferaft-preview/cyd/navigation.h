#ifndef LR_CYD_NAVIGATION_H
#define LR_CYD_NAVIGATION_H
#include "panel.h"

/* Read-only snapshots of pre-paginated, guest-approved content. Changing any
   backing content, credential or permission requires a new revision. */
enum { CYD_GROUPS=4, CYD_MAX_GUIDES=24, CYD_MAX_NOTICES=16 };
typedef struct { uint16_t id; uint8_t pages; } Entry;
typedef struct {
    Entry item[CYD_MAX_GUIDES];
    uint8_t count;
} Topics;
typedef struct {
    Entry entry;
    bool urgent;
    uint32_t expires; /* zero means no expiry */
} PublicNotice;
typedef struct {
    Topics group[CYD_GROUPS]; /* aid, water, checklists, power */
    PublicNotice notices[CYD_MAX_NOTICES];
    uint8_t count;
    bool ready, wifi, allow_join_code, spanish, clock_known;
    uint32_t now;
    unsigned revision;
} PublicSnapshot;
typedef struct {
    View view;
    Gesture touch;
    unsigned revision;
    uint8_t group, offset, index, part;
    bool ready, spanish, dimmed, clock_known;
    uint16_t notice_id;
    unsigned notice_pages;
} Navigation;

static inline unsigned group_size(const Topics *g){
    return g->count<=CYD_MAX_GUIDES?g->count:0;
}
static inline Entry top_notice(const PublicSnapshot *s){
    Entry best={0};
    bool urgent=false;
    if(!s->ready||s->count>CYD_MAX_NOTICES)return best;
    for(unsigned i=0;i<s->count;i++){
        PublicNotice n=s->notices[i];
        if(!n.entry.id||!n.entry.pages||(n.expires&&(!s->clock_known||n.expires<=s->now)))continue;
        if(!best.id||(!urgent&&n.urgent)){best=n.entry;urgent=n.urgent;}
    }
    return best;
}
static inline void home(Navigation *n){
    n->view.page=HOME;
    n->group=n->offset=n->index=n->part=0;
}
static inline void layout(Navigation *n,const PublicSnapshot *s){
    View *v=&n->view;
    ++v->generation;
    v->rows=0;
    v->first=v->last=true;
    unsigned count=group_size(&s->group[n->group]);
    if(v->page==TOPICS){
        unsigned left=count>n->offset?count-n->offset:0;
        v->rows=left>3?3:left;
        v->first=n->offset==0;
        v->last=left<=3;
    }else if(v->page==GUIDE||v->page==NOTICE){
        unsigned pages=v->page==GUIDE?s->group[n->group].item[n->index].pages:n->notice_pages;
        v->first=n->part==0;
        v->last=(unsigned)n->part+1>=pages;
    }
}
/* Call before drawing and before dispatching any input. A true result requires
   immediately blanking the panel and any cached code before a new frame. */
static inline bool refresh(Navigation *n,const PublicSnapshot *s){
    Entry notice=top_notice(s);
    bool wifi=s->ready&&s->wifi,sharing=wifi&&s->allow_join_code;
    bool content=n->revision!=s->revision||n->ready!=s->ready;
    bool changed=content||n->view.wifi!=wifi||n->view.sharing!=sharing||
        n->notice_id!=notice.id||n->notice_pages!=notice.pages||s->clock_known!=n->clock_known;
    if(!changed)return false;
    if(content){home(n);n->spanish=s->spanish;}
    if((!wifi&&(n->view.page==JOIN||n->view.page==PORTAL))||
       (!sharing&&n->view.sharing&&n->view.page==JOIN))home(n);
    if(n->view.page==NOTICE)n->part=0;
    n->ready=s->ready;n->revision=s->revision;n->clock_known=s->clock_known;
    n->notice_id=notice.id;n->notice_pages=notice.pages;
    n->view.wifi=wifi;n->view.sharing=sharing;
    layout(n,s);
    return true;
}
static inline void idle(Navigation *n,const PublicSnapshot *s){
    refresh(n,s);home(n);n->spanish=s->spanish;n->dimmed=true;layout(n,s);
}
static inline Action press(Navigation *n,const PublicSnapshot *s,Point p,bool down){
    refresh(n,s);
    View *v=&n->view;
    Action a=gesture(&n->touch,*v,p,down,n->dimmed||!n->ready);
    if(down)n->dimmed=false;
    switch(a){
    case WIFI:v->page=JOIN;break;
    case OPEN:v->page=PORTAL;break;
    case LANG:v->page=LANGUAGE;break;
    case ENGLISH:case SPANISH:n->spanish=a==SPANISH;break;
    case GO_HOME:home(n);break;
    case NEWS:v->page=NOTICE;n->part=0;break;
    case AID:case WATER:case LISTS:case POWER:
        n->group=a==AID?0:a==WATER?1:a==LISTS?2:3;
        n->offset=0;v->page=TOPICS;break;
    case FIRST:case SECOND:case THIRD:{
        unsigned i=n->offset+(a-FIRST);
        const Topics *g=&s->group[n->group];
        if(i>=group_size(g)||!g->item[i].id||!g->item[i].pages)return NONE;
        n->index=(uint8_t)i;n->part=0;v->page=GUIDE;break;
    }
    case NEXT:if(v->page==TOPICS)n->offset+=3;else n->part++;break;
    case FIRST_PAGE:n->offset=0;break;
    case BACK:n->part--;break;
    case DONE:case LIST:v->page=TOPICS;n->part=0;n->index=0;break;
    default:return NONE;
    }
    layout(n,s);
    return a;
}
#endif
