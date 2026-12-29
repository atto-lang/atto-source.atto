// Differential oracle for the bootstrap ASCII profile only.
#include <assert.h>
#include <stdint.h>
#include <string.h>
#include <stdio.h>
#include "lexer.h"

static int classify(int b) {
    if (b == -1) return 3;
    if (b <= 0 || b > 127) return -1;
    if (strchr(" \t\r\n", b)) return 0;
    if (strchr("_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", b)) return 1;
    if (strchr("0123456789", b)) return 2;
    return strchr("()*+,-:;={}", b) ? b : -1;
}

static void scan(const char *s, const char **tokens, size_t count, int terminal) {
    size_t start = 0, pos = 0, n = 0, len = strlen(s);
    int pending = 0;
    for (size_t fuel = 2 * len + 2; fuel; --fuel) {
        assert(pos <= len);
        int result = seed_lex_step(start, pos, pending, pos == len ? -1 : (unsigned char)s[pos]);
        if (result < 0 || result == 3) {
            assert(result == terminal && n == count);
            if (result == 3) assert(pos == len);
            return;
        }
        if (result < 3) {
            pending = result;
            ++pos;
            if (!pending) start = pos;
            continue;
        }
        size_t end = result / 256;
        assert(n < count && start < end && end <= len);
        assert(result % 256 == classify(s[start]));
        assert(strlen(tokens[n]) == end - start);
        assert(!memcmp(s + start, tokens[n++], end - start));
        start = pos = end;
        pending = 0;
    }
    assert(0 && "scanner failed to terminate");
}

int main(void) {
    for (int b = -2; b <= 256; ++b) {
        int k = classify(b);
        assert(seed_byte_kind(b) == k);
        assert(seed_lex_step(7,7,0,b) == (k < 4 ? k : 8*256+k));
        assert(seed_lex_step(0,7,1,b) == (k < 0 ? -1 : k == 1 || k == 2 ? 1 : 7*256+1));
        assert(seed_lex_step(0,7,2,b) == (k < 0 ? -1 : k == 1 ? -4 : k == 2 ? 2 : 7*256+2));
    }
    const char *tokens[] = {"pub","fnc","main","(",")",":","int","{","return","_x2","+","42",";","}"};
    scan("pub fnc main(): int {\r\n return _x2+42;}", tokens, 14, 3);
    scan(" \t\n", NULL, 0, 3);
    scan("", NULL, 0, 3);
    scan("pub", tokens, 1, 3);
    scan("12x", NULL, 0, -4);
    scan("abc\xff", NULL, 0, -1);
    assert(seed_lex_step(0,65536,2,-1) == 65536*256+2);
    assert(seed_lex_step(65535,65535,0,'+') == 65536*256+'+');
    assert(seed_lex_step(65536,65536,0,-1) == 3);
    assert(seed_lex_step(0,65536,1,'a') == -3);
    assert(seed_lex_step(0,INT64_MAX,1,-1) == -3);
    assert(seed_lex_step(INT64_MIN,0,1,-1) == -2);
    assert(seed_lex_step(0,INT64_MIN,1,-1) == -2);
    assert(seed_lex_step(0,1,3,-1) == -2);
    assert(seed_lex_step(0,1,-1,-1) == -2);
    assert(seed_lex_step(1,0,1,-1) == -2);
    assert(seed_lex_step(0,1,INT64_MIN,-1) == -2);
    assert(seed_lex_step(0,0,INT64_MAX,-1) == -2);
    assert(seed_lex_step(0,0,1,-1) == -2);
    assert(seed_lex_step(0,1,0,-1) == -2);
    assert(seed_byte_kind(INT64_MIN) == -1 && seed_byte_kind(INT64_MAX) == -1);
    puts("PASS: ASCII lexer host projection under UBSan");
}
