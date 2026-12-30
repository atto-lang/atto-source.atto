// Restricted synchronous output ABI for bootstrap_emit.atto only.
// One outstanding literal or formatted integer, consumed by the next print.
// Buffer until success so an ABI violation cannot publish a partial module.
#include <stdint.h>
#include <inttypes.h>
#include <stdio.h>
#include <string.h>

extern int64_t seed_emit_llvm(int64_t);
static char buffer[512];
static size_t length;
static int pending, failed;

int64_t ores_string_literal(const char *text, int64_t n) {
    if (failed || pending || n<0 || (uint64_t)n>sizeof buffer-length) {
        failed=1;
        return 0;
    }
    memcpy(buffer+length,text,(size_t)n);
    length+=(size_t)n;
    pending=1;
    return 1;
}
int64_t ores_string_from_i64(int64_t value) {
    char digits[32];
    int n=snprintf(digits,sizeof digits,"%" PRId64,value);
    return ores_string_literal(digits,n>0 && n<(int)sizeof digits ? n : -1);
}
int64_t ores_string_print(int64_t handle,int64_t newline) {
    if (failed || !pending || handle!=1 || (newline!=0 && newline!=1) ||
        (newline && length==sizeof buffer)) {
        failed=1;
        return -1;
    }
    pending=0;
    if (newline) buffer[length++]='\n';
    return 0;
}
int emit_program(int64_t value) {
    length=0;
    pending=failed=0;
    if (seed_emit_llvm(value)!=0 || failed || pending || !length) return -1;
    return fwrite(buffer,1,length,stdout)==length ? 0 : -1;
}
