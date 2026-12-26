/* The USB line. One text line in, one text line out. */
#pragma once
#include <stdbool.h>
#include <stddef.h>
void lr_console_open(void);
bool lr_console_line(char *out, size_t cap);      /* waits up to a tenth of a second; too long lines are dropped */
void lr_console_write(const char *text);           /* adds the line end; never waits for a missing computer */
