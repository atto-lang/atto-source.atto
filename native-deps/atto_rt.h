// Minimal host-side output ABI for the compiled stage-0 emitter.
#ifndef ATTO_SESSION_SEED_IO_H
#define ATTO_SESSION_SEED_IO_H
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
static void atto_print_i64(int64_t v) { printf("%" PRId64, v); }
static void atto_print_str(const unsigned char *s, size_t n) {
    if (fwrite(s, 1, n, stdout) != n) exit(1);
}
static void atto_print_newline(void) { putchar('\n'); }
static _Noreturn void atto_unreachable(void) { abort(); }
#endif
