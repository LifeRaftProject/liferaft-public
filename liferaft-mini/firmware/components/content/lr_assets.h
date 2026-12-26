/* The built-in pages. tools/prepare.js writes the table from the verified frontend build. */
#pragma once
#include "lr_base.h"
enum { LR_GUEST = 1, LR_SETUP = 2, LR_ADMIN = 4 };
typedef struct { const char *url, *type, *csp, *etag; uint8_t surfaces; bool forever, packed; uint32_t offset, length; uint8_t sha[32]; } lr_asset;
extern const lr_asset LR_ASSETS[];
extern const int LR_ASSET_COUNT;
extern const uint8_t lr_asset_bytes[];
extern const char LR_CONTENT_VERSION[], LR_CONTENT_DATE[];
extern const uint8_t LR_PUBLISHER_KEY[65];
