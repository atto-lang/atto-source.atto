// A closed scalar expression is a tree. Each evaluated node appears once,
// and a conditional contributes only the child actually selected.
typedef struct ScalarTrace {
    int count, order[NODES];
    int64_t values[NODES];
} ScalarTrace;

static const char *scalar_opcode(const Expr *e) {
    switch(e->op) {
    case LITERAL: return "const";
    case NEGATE: return "neg";
    case POSITIVE: return "pos";
    case ADD: return "add";
    case SUB: return "sub";
    case MUL: return "mul";
    case QUOTIENT: return "div";
    case REMAINDER: return "rem";
    case ASHR: return "ashr";
    case EXCLUSIVE_OR: return "xor";
    case COMPARE:
        switch(e->at.kind) {
        case EQ_K: return "eq";
        case NE_K: return "ne";
        case '<': return "lt";
        case '>': return "gt";
        case LE_K: return "le";
        case GE_K: return "ge";
        default: return NULL;
        }
    case CHOOSE: return "choose";
    default: return NULL;
    }
}

static ScalarTrace *trace_start(Program *p) {
    static ScalarTrace log;
    if(p->nf!=1 || p->modules_used || p->shapes_used || p->fn[0].count)
        fail_at(p,p->tok,-72);
    for(int i=1;i<=CORE;i++) if(p->aliases[i].kind) fail_at(p,p->aliases[i],-72);
    for(int i=0;i<p->used;i++) {
        const Expr *e=&p->nodes[i];
        if(e->op!=BRANCH && e->op!=ALTERNATE && !scalar_opcode(e)) fail_at(p,e->at,-72);
    }
    log.count=0;
    return &log;
}

static int trace_write(const Program *p,const ScalarTrace *log) {
    if(puts("atto.scalar.v1")<0) return EXIT_FAILURE;
    for(int i=0;i<log->count;i++) {
        int id=log->order[i];
        const Expr *e=&p->nodes[id];
        const char *op=scalar_opcode(e);
        if(e->op==CHOOSE) op=log->values[e->slot]?"guard1":"guard0";
        if(printf("%s %s %" PRId64 "\n",e->type==I64?"i64":"bool",op,log->values[id])<0)
            return EXIT_FAILURE;
    }
    return puts("return i64")<0 || fflush(stdout)!=0 ? EXIT_FAILURE : EXIT_SUCCESS;
}
