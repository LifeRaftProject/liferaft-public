/* What an update file says about itself, before anything is written. The signature is checked by the chip's own update code. */
#pragma once
#include "lr_base.h"
#define LR_UPDATE_HEAD 344         /* image header, segment header, Espressif's description, ours */
#define LR_BOARD_MAGIC 0x3142524Cu /* "LRB1" */
typedef struct { uint32_t magic; char board[40]; uint32_t for_tests; } lr_board_mark;   /* follows esp_app_desc_t */
typedef struct { char version[32], project[32], board[40]; } lr_update_facts;
bool lr_update_read(const uint8_t *head, size_t len, lr_update_facts *out);
