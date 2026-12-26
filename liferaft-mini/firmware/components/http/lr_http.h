/* Reads the start of a request and writes the start of an answer. The same for the chip and for the tests. */
#pragma once
#include "lr_app.h"
#define LR_HTTP_HEAD 1400
#define LR_HTTP_MOST 2048                                               /* bytes of a request before its body */
enum { LR_HTTP_MORE = 0, LR_HTTP_BAD = -1, LR_HTTP_TOO_LONG = -2 };
/* Reads the start of a request in place: every pointer in q leads into text. Returns where the body begins, or one of the words above.
   Strict on purpose. What a browser never sends is refused instead of guessed. */
int lr_http_read(char *text, size_t len, lr_request *q);
bool lr_http_end(const char *text, size_t len);                         /* is it complete, or hopeless? */
size_t lr_http_length(const lr_answer *o);                              /* of the body */
size_t lr_http_head(const lr_answer *o, bool close, char out[LR_HTTP_HEAD]);   /* 0 when it doesn't fit */
