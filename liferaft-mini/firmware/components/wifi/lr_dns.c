#include "lr_dns.h"
#include <stdbool.h>
#include <string.h>
size_t lr_dns_answer(const uint8_t *q, size_t len, const uint8_t address[4], uint8_t *out, size_t cap) {
    if (len < 17 || len > 512 || cap < len + 16) return 0;
    if (q[2] & 0x80 || (q[2] & 0x78)) return 0;                          /* an answer, or not a plain question */
    if (q[4] || q[5] != 1 || q[6] || q[7]) return 0;                     /* exactly one question */
    size_t at = 12, name = 0;
    while (at < len && q[at]) { if (q[at] > 63) return 0; name += q[at] + 1u; at += q[at] + 1u; if (name > 254) return 0; }
    if (at + 5 > len) return 0;
    at++;
    bool a = q[at] == 0 && q[at + 1] == 1 && q[at + 2] == 0 && q[at + 3] == 1;
    size_t end = at + 4;                                                 /* extras after the question are dropped */
    memcpy(out, q, end);
    out[2] = (uint8_t)(0x84 | (q[2] & 1)); out[3] = 0;                   /* answer, from the source, no recursion */
    memset(out + 6, 0, 6);
    if (!a) return end;                                                  /* the name exists, but has nothing of this kind */
    out[7] = 1;
    const uint8_t record[12] = { 0xC0, 12, 0, 1, 0, 1, 0, 0, 0, 10, 0, 4 };
    memcpy(out + end, record, 12);
    memcpy(out + end + 12, address, 4);
    return end + 16;
}
