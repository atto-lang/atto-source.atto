// Host projection. The native Atto suite independently checks these functions.
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include "lexer.h"
#include "precedence.h"

static int64_t parse(const char *s) {
    int64_t state = 0;
    for (int i = 0; s[i]; ++i) state = seed_prec_feed(state, i, s[i]);
    return seed_prec_finish(state);
}

static int eval_op(int a, char op, int b) {
    return op == '+' ? a+b : op == '-' ? a-b : a*b;
}

int main(void) {
    const char ops[] = "+-*";
    char input[32];
    for (int a=0; a<=20; ++a) for (int b=0; b<=20; ++b)
    for (int c=0; c<=20; ++c) for (int i=0; i<3; ++i) for (int j=0; j<3; ++j) {
        snprintf(input, sizeof input, "%d %c %d%c%d", a, ops[i], b, ops[j], c);
        int n = ops[j]=='*' ? eval_op(a,ops[i],b*c) : eval_op(eval_op(a,ops[i],b),ops[j],c);
        int want = n < -64 ? -5 : n > 63 ? -6 : 0xb0042 + (n & 127)*256;
        assert(parse(input) == want);
    }
    assert(parse("1 2")==-30 && parse("1+")==-24 && parse("1+*3")==-30);
    assert(parse("9999+9999-9999")==-32 && parse("9999*2*0")==-32);
    assert(parse("10000")==-31 && parse(" 00042 ")==731714);
    assert(parse("0-64")==0xb4042 && parse("0-65")==-5);
    assert(seed_prec_finish(INT64_MAX)==-20 && seed_prec_finish(INT64_MIN)==INT64_MIN);
    int64_t state=0;
    for (int i=0; i<65535; ++i) state=seed_prec_feed(state,i,' ');
    assert(seed_prec_finish(seed_prec_feed(state,65535,'9'))==0xb0942);
    assert(seed_prec_feed(state,65536,'9')==-21);
    puts("PASS: 83349 precedence combinations and boundary checks under UBSan");
}
