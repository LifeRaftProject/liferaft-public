/* Answers every name with the Mini's own address. It never claims that other services exist. */
#pragma once
#include <stddef.h>
#include <stdint.h>
/* Returns the length of the answer, or 0 when the question deserves none. */
size_t lr_dns_answer(const uint8_t *question, size_t len, const uint8_t address[4], uint8_t *out, size_t cap);
