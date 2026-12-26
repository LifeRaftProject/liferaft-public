/* The owner's supplies and notes: what there is, how much goes in a day, and what happened. Only the owner sees them.
   Each supply and each note is a record of its own, so a loss of power during a write costs at most that one. They are
   kept without encryption, like everything on the Mini that guests can't reach. */
#pragma once
#include "lr_base.h"

#define LR_SUPPLIES 16
#define LR_SUPPLY_NAME 40              /* characters */
#define LR_SUPPLY_NAME_BYTES 120
#define LR_SUPPLY_UNIT 12              /* characters */
#define LR_SUPPLY_UNIT_BYTES 36
#define LR_SUPPLY_MOST 9999999         /* an amount, in tenths */
#define LR_NOTES 24                    /* places. The oldest goes when a new one needs room. */
#define LR_NOTE 160                    /* characters */
#define LR_NOTE_BYTES 480
#define LR_NOTE_PAGE 10                /* notes in one answer */

typedef struct { uint32_t seq, have, use, counted; } lr_supply_head; /* have and use in tenths; use 0: not known. seq 0: free */
typedef struct { uint32_t seq, time; } lr_note_head;                 /* seq 0: free */

typedef struct {
    const lr_platform *p;
    lr_supply_head supplies[LR_SUPPLIES];
    lr_note_head notes[LR_NOTES];
    uint32_t next;
} lr_desk;

void lr_desk_open(lr_desk *s, const lr_platform *p);
int lr_supply_find(const lr_desk *s, uint32_t seq);              /* the place, or -1. With 0, a free place. */
int lr_supply_list(const lr_desk *s, int places[LR_SUPPLIES]);   /* in the order they were added */
/* Adds at a free place, or changes the supply at this one. The texts must already be checked. */
bool lr_supply_save(lr_desk *s, int at, const char *name, const char *unit, uint32_t have, uint32_t use, uint32_t now);
/* name holds LR_SUPPLY_NAME_BYTES + 1, unit LR_SUPPLY_UNIT_BYTES + 1 */
bool lr_supply_read(const lr_desk *s, int at, char *name, char *unit);
bool lr_supply_remove(lr_desk *s, int at);

bool lr_note_add(lr_desk *s, const char *text, uint32_t now);
int lr_note_find(const lr_desk *s, uint32_t seq);                /* the place, or -1 */
int lr_note_list(const lr_desk *s, int places[LR_NOTES]);        /* newest first */
/* text holds LR_NOTE_BYTES + 1 */
bool lr_note_read(const lr_desk *s, int at, char *text);
bool lr_note_remove(lr_desk *s, int at);
bool lr_notes_clear(lr_desk *s);
