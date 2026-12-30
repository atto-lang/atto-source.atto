// The generated seed owns all C syntax. Keep its static functions private.
#include "seed.c"
extern int atto_check_session_v1(int, const char *const *, char *, size_t);

static int bytes(const char *s) {
    for (; *s; ++s)
        if (atto_fn0_emit_session(1, (unsigned char)*s)) return 1;
    return 0;
}

int main(int argc, char **argv) {
    const char *args[7];
    char plan[196];
    if (argc != 7) return 1;
    for (int i = 0; i < 7; ++i) args[i] = argv[i];
    if (atto_check_session_v1(argc, args, plan, sizeof plan)) {
        fputs("ATTO-E-BACKEND-SESSION\n", stderr);
        return 1;
    }
    return atto_fn0_emit_session(0, 0) || bytes(args[5]) ||
           atto_fn0_emit_session(2, 0) || bytes(plan) ||
           atto_fn0_emit_session(3, 0) || fflush(stdout) || ferror(stdout);
}
