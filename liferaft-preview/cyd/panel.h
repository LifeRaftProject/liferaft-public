#ifndef LR_CYD_PANEL_H
#define LR_CYD_PANEL_H
#include <stdbool.h>
#include <stdint.h>

/* Candidate only. ESP32-2432S028R dual USB. No installer or board detection. */
#define CYD_BOARD_ID "esp32-2432s028r-ili9342-dual-usb"
enum { CYD_WIDTH=320, CYD_HEIGHT=240, CYD_ROTATION=0, CYD_RGB=1, CYD_INVERT=0,
       CYD_TFT_SCK=14, CYD_TFT_MOSI=13, CYD_TFT_MISO=12, CYD_TFT_CS=15, CYD_DC=2,
       CYD_TOUCH_SCK=25, CYD_TOUCH_MOSI=32, CYD_TOUCH_MISO=39,
       CYD_TOUCH_CS=33, CYD_IRQ=36, CYD_PRESSURE=400, CYD_BACKLIGHT=21,
       CYD_RED_N=4, CYD_GREEN_N=16, CYD_BLUE_N=17, CYD_AMBIENT=34,
       CYD_HIGHLIGHT_MS=220, CYD_COALESCE_MS=150, CYD_FRAME_BYTES=320*240 };
typedef enum { HOME, JOIN, PORTAL, LANGUAGE, TOPICS, GUIDE, NOTICE } Screen;
typedef enum { NONE, WIFI, AID, WATER, NEWS, LISTS, POWER, OPEN, LANG, GO_HOME,
               ENGLISH, SPANISH, FIRST, SECOND, THIRD, BACK, NEXT, LIST, DONE, FIRST_PAGE } Action;
typedef struct { int xmin,xmax,ymin,ymax; } Calibration;
typedef struct { int x,y; } Point;
typedef struct {
    Screen page;
    unsigned generation; /* increment on every navigation, content or permission change */
    bool wifi, sharing, first, last;
    unsigned rows;
} View;
typedef struct { bool down; unsigned generation; Screen page; Action armed; } Gesture;
static const Calibration reference={300,3650,250,3800};

/* Raw controller axes. Normalize each raw channel before swapping and mirroring.
   No other transform is allowed upstream. Confirm against a physical corner test. */
static inline bool point(Calibration c,int x,int y,int pressure,Point *out){
    if(!out||pressure<CYD_PRESSURE||x<0||y<0||x>4095||y>4095||
       c.xmin<0||c.ymin<0||c.xmax>4095||c.ymax>4095||c.xmin>=c.xmax||c.ymin>=c.ymax)return false;
    x=x<c.xmin?c.xmin:x>c.xmax?c.xmax:x;
    y=y<c.ymin?c.ymin:y>c.ymax?c.ymax:y;
    out->x=((c.ymax-y)*319+(c.ymax-c.ymin)/2)/(c.ymax-c.ymin);
    out->y=((c.xmax-x)*239+(c.xmax-c.xmin)/2)/(c.xmax-c.xmin);
    return true;
}
static inline bool inside(Point p,int x,int y,int w,int h){
    return p.x>=x&&p.x<x+w&&p.y>=y&&p.y<y+h;
}
static inline Action target(View v,Point p){
    if(v.page==HOME){
        static const Action tiles[]={WIFI,AID,WATER,NEWS,LISTS,POWER};
        for(int i=0;i<6;i++)if(inside(p,6+i%3*106,30+i/3*62,96,58))
            return i==0&&!v.wifi?NONE:tiles[i];
        if(inside(p,6,156,150,44)&&v.wifi)return OPEN;
        if(inside(p,164,156,150,44))return LANG;
    }else if(v.page==JOIN||v.page==PORTAL){
        if(inside(p,194,191,120,44))return GO_HOME;
        if(inside(p,194,143,120,44)&&v.wifi)return v.page==JOIN?OPEN:WIFI;
    }else if(v.page==LANGUAGE){
        if(inside(p,6,98,150,58))return ENGLISH;
        if(inside(p,164,98,150,58))return SPANISH;
        if(inside(p,6,190,308,44))return GO_HOME;
    }else if(v.page==TOPICS){
        for(int i=0;i<3&&(unsigned)i<v.rows;i++)if(inside(p,6,33+51*i,308,46))return (Action)(FIRST+i);
        if(inside(p,6,190,150,44))return GO_HOME;
        if(inside(p,164,190,150,44)&&!(v.first&&v.last))return v.last?FIRST_PAGE:NEXT;
    }else if(v.page==GUIDE||v.page==NOTICE){
        if(v.page==NOTICE&&v.first&&v.last)return inside(p,6,190,308,44)?GO_HOME:NONE;
        if(inside(p,6,190,96,44))return v.first?(v.page==GUIDE?LIST:NONE):BACK;
        if(inside(p,112,190,96,44))return GO_HOME;
        if(inside(p,218,190,96,44))return v.last?(v.page==GUIDE?DONE:NONE):NEXT;
    }
    return NONE;
}
static inline bool guest_code_allowed(View v){
    return v.wifi&&(v.page==PORTAL||(v.page==JOIN&&v.sharing));
}
/* Supply the last valid coordinate on release. Reject a drag that re-enters. */
static inline Action gesture(Gesture *g,View v,Point p,bool pressed,bool dimmed){
    Action hit=target(v,p);
    if(!g->down){
        if(pressed)*g=(Gesture){true,v.generation,v.page,dimmed?NONE:hit};
        return NONE;
    }
    if(dimmed||g->generation!=v.generation||g->page!=v.page||hit!=g->armed)g->armed=NONE;
    if(pressed)return NONE;
    Action result=g->armed;
    *g=(Gesture){0};
    return result;
}
#endif
