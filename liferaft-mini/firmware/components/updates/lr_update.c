#include "lr_update.h"
#include <string.h>
static bool text(char *out, const uint8_t *from, size_t len) { memcpy(out, from, len); return memchr(out, 0, len) != NULL; }
bool lr_update_read(const uint8_t *h, size_t len, lr_update_facts *out) {
    memset(out, 0, sizeof *out);
    static const uint8_t described[4] = { 0x32, 0x54, 0xCD, 0xAB };
    if (len < LR_UPDATE_HEAD || h[0] != 0xE9 || memcmp(h + 32, described, 4)) return false;
    if (!text(out->version, h + 48, 32) || !text(out->project, h + 80, 32)) return false;
    lr_board_mark mark;
    memcpy(&mark, h + 288, sizeof mark);
    if (mark.magic == LR_BOARD_MAGIC && memchr(mark.board, 0, sizeof mark.board)) memcpy(out->board, mark.board, sizeof mark.board);
    return true;
}
