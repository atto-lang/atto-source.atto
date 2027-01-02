// Restricted synchronous output ABI for bootstrap_emit.atto only.
// One outstanding literal or formatted integer, consumed by the next print.
// Buffer until success so an ABI violation cannot publish a partial module.
#include <stdint.h>
#include <inttypes.h>
#include <stdio.h>
#include <string.h>


static char buffer[2 * 1024 * 1024];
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
// The LLVM emitter now uses static literal handles for constant text.
// Keep the bootstrap's single-pending-value and bounded-output contract.
int64_t ores_string_static_literal(const char *text, int64_t n) {
    return ores_string_literal(text,n);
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
// Numeric console output now bypasses the general guest String value.
int64_t ores_string_print_i64(int64_t value,int64_t newline) {
    return ores_string_print(ores_string_from_i64(value),newline);
}
// Export names are the only source-derived text allowed in LLVM output.
// Recheck the complete identifier before copying anything into the buffer.
int emit_identifier(const unsigned char *s,size_t n) {
    if(!n) return -1;
    for(size_t i=0;i<n;i++) {
        unsigned c=s[i];
        if(c!='_' && !(c>='A' && c<='Z') && !(c>='a' && c<='z') &&
           !(i && c>='0' && c<='9')) return -1;
    }
    if(ores_string_print(ores_string_literal((const char *)s,(int64_t)n),0)) return -1;
    return (int)ores_string_print(ores_string_literal("__",2),0);
}
int publish_module(void) {
    if (failed || pending || !length) return -1;
    return fwrite(buffer,1,length,stdout)==length ? 0 : -1;
}
