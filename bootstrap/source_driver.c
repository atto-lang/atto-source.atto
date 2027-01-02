// Bootstrap ABI adapter. All input comes from the supplied stdin stream.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

extern int64_t seed_lex_step(int64_t,int64_t,int64_t,int64_t);
extern int64_t seed_program_step(int64_t,int64_t,int64_t,int64_t);
extern int64_t seed_program_word(int64_t);
extern int64_t seed_unit_word(int64_t);
extern int64_t seed_unit_step(int64_t,int64_t);
extern int64_t seed_prec_feed(int64_t,int64_t,int64_t);
extern int64_t seed_prec_finish(int64_t);

enum { LIMIT = 65536 };
typedef struct { const unsigned char *bytes; size_t length; } Source;
typedef struct { int kind; size_t start, end; } Token;
typedef struct { int code; size_t start, end; } Diagnostic;

static int reject(Diagnostic d) {
    fprintf(stderr, "{\"code\":%d,\"start\":%zu,\"end\":%zu}\n",d.code,d.start,d.end);
    return EXIT_FAILURE;
}

static Token next_token(Source src, size_t *cursor, int wide) {
    size_t start = *cursor;
    int pending = 0;
    for (;;) {
        size_t pos = *cursor;
        int b = pos == src.length ? -1 : src.bytes[pos];
        int64_t step = wide ? seed_program_step(start,pos,pending,b) : seed_lex_step(start,pos,pending,b);
        if (step < 0) return (Token){(int)step,pos,pos+(pos<src.length)};
        if (step == 3 && pos == src.length && !pending) return (Token){3,pos,pos};
        if (step <= 2 && pos < src.length) {
            pending = (int)step;
            ++*cursor;
            if (!pending) start = *cursor;
            continue;
        }
        // A delimiter may be replayed exactly once after a pending token.
        size_t end = (size_t)step / 256;
        int kind = (int)(step % 256);
        if (step < 256 || end <= start || end > src.length || end != pos + !pending ||
            (pending ? kind != pending : kind != b))
            return (Token){-43,start,pos};
        *cursor = end;
        if (kind == 1 && end-start <= (wide ? 8u : 6u)) {
            int64_t word = 0;
            for (size_t i=start; i<end; ++i) word = word*128 + src.bytes[i];
            kind = (int)(wide ? seed_program_word(word) : seed_unit_word(word));
        }
        return (Token){kind,start,end};
    }
}

static int compile(Source src) {
    size_t cursor = 0, expr_start = 0;
    int phase = 0;
    int64_t fragment = -1;
    for (;;) {
        Token t = next_token(src,&cursor,0);
        int next = t.kind < 0 ? t.kind : (int)seed_unit_step(phase,t.kind);
        if (next < 0) return reject((Diagnostic){next,t.start,t.end});
        if (phase == 8) expr_start = t.end;
        if (phase == 9 && next == 10) {
            // Keep whitespace between digits. Concatenating tokens would
            // silently turn an invalid split decimal into a different value.
            int64_t state = 0;
            for (size_t i=expr_start; i<t.start; ++i) {
                state = seed_prec_feed(state,i,src.bytes[i]);
                if (state < 0) return reject((Diagnostic){(int)state,i,i+1});
            }
            fragment = seed_prec_finish(state);
            if (fragment < 0) return reject((Diagnostic){(int)fragment,expr_start,t.start});
        }
        if (next == 12 && t.kind == 3) break;
        if (t.kind == 3) return reject((Diagnostic){-43,t.start,t.end});
        phase = next;
    }
    // Wrap only a complete i64.const <one-byte signed LEB> end fragment.
    if (fragment < 0 || (fragment & ~INT64_C(0x7f00)) != 0x0b0042)
        return reject((Diagnostic){-44,0,src.length});
    int imm = (int)(fragment >> 8) & 127;
    int value = imm >= 64 ? imm-128 : imm;
    if (printf("define i32 @main() {\n  ret i32 %d\n}\n",value) < 0) return EXIT_FAILURE;
    return fflush(stdout) == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}

#include "program.h"

int main(int argc, char **argv) {
    static unsigned char bytes[LIMIT+1];
    size_t n = fread(bytes,1,sizeof bytes,stdin);
    if (ferror(stdin)) return reject((Diagnostic){-45,n,n});
    if (n > LIMIT) return reject((Diagnostic){-21,LIMIT,LIMIT+1});
    if(argc>=2 && (!strcmp(argv[1],"--program") || !strcmp(argv[1],"--sleb") || !strcmp(argv[1],"--scalar-ir"))) {
        enum { DEFAULT, CORE_ONLY, ALLOC_ONLY, HOSTED } profile=DEFAULT;
        int provider=0;
        for(int i=2;i<argc;i++) {
            if(profile==DEFAULT && !strcmp(argv[i],"--profile=std")) profile=HOSTED;
            else if(profile==DEFAULT && !strcmp(argv[i],"--profile=core")) profile=CORE_ONLY;
            else if(profile==DEFAULT && !strcmp(argv[i],"--profile=alloc")) profile=ALLOC_ONLY;
            else if(!provider && !strcmp(argv[i],"--allocator-provider=bounded-arena")) provider=1;
            else return reject((Diagnostic){-62,0,0});
        }
        // With no profile flag, preserve freestanding provider-based admission.
        // An explicit core boundary cannot be widened by a provider flag.
        if(profile==ALLOC_ONLY && !provider) return reject((Diagnostic){-63,0,0});
        return program((Source){bytes,n},!strcmp(argv[1],"--sleb"),profile==HOSTED,
                       provider && profile!=CORE_ONLY,!strcmp(argv[1],"--scalar-ir"));
    }
    if (argc!=1) return EXIT_FAILURE;
    return compile((Source){bytes,n});
}
