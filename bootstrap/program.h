// Stage 0 storage adapter. Tokens borrow the immutable source. AST children
// are indices into a monotonic arena and always precede their parents.
#include <inttypes.h>
#include <string.h>
#include <setjmp.h>

extern int64_t seed_binding_mode(int64_t,int64_t);
extern int publish_module(void);
extern int64_t seed_emit_llvm(int64_t,int64_t,int64_t,int64_t);
extern int64_t seed_infix_power(int64_t);
extern int64_t seed_sleb_group(int64_t);
extern int64_t seed_sleb_tail(int64_t);

enum { FUNCTIONS=64, SLOTS=64, ARGS=8, NODES=8192, DEPTH=96, WORK=100000 };
typedef enum { LITERAL, NAME, NEGATE, ADD, SUB, MUL, CALL } Op;
typedef enum { I64 } Type;
typedef struct {
    Op op;
    Type type;
    Token at;
    int left, right, slot, argc, args[ARGS];
    int64_t value;
} Expr;
typedef struct {
    Token name, names[SLOTS];
    int arity, count, init[SLOTS], mode[SLOTS], result;
    int visiting;
} Function;
typedef struct {
    Source src;
    size_t cursor;
    Token tok;
    int nf, used, fuel, entry;
    Function fn[FUNCTIONS];
    Expr nodes[NODES];
    jmp_buf escape;
} Program;

static _Noreturn void fail_at(Program *p, Token t, int code) {
    reject((Diagnostic){code,t.start,t.end});
    longjmp(p->escape,1);
}
static int same(Program *p, Token a, Token b) {
    size_t len=a.end-a.start;
    return len==b.end-b.start && !memcmp(p->src.bytes+a.start,p->src.bytes+b.start,len);
}
static void advance(Program *p) {
    Token t=next_token(p->src,&p->cursor,1);
    if(t.kind<0) fail_at(p,t,t.kind);
    p->tok=t;
}
static Token take(Program *p,int k) {
    Token t=p->tok;
    if(t.kind!=k) fail_at(p,t,-40);
    advance(p);
    return t;
}
static int node(Program *p, Expr e) {
    if(p->used==NODES) fail_at(p,e.at,-50);
    e.type=I64;
    p->nodes[p->used]=e;
    return p->used++;
}
static int lookup(Program *p,Function *f,Token t) {
    for(int i=f->count-1;i>=0;i--) if(same(p,t,f->names[i])) return i;
    return -1;
}
static void bind_slot(Program *p,Function *f,Token t,int init,int mode) {
    if(f->count==SLOTS) fail_at(p,t,-50);
    if(init<0 && lookup(p,f,t)>=0) fail_at(p,t,-51);
    f->mode[f->count]=mode;
    f->names[f->count]=t;
    f->init[f->count++]=init;
}
static int literal(Program *p,int negative) {
    Token t=take(p,2);
    uint64_t n=0, limit=(uint64_t)INT64_MAX+negative;
    for(size_t i=t.start;i<t.end;i++) {
        unsigned digit=p->src.bytes[i]-'0';
        if(n>(limit-digit)/10) fail_at(p,t,-52);
        n=n*10+digit;
    }
    int64_t v=n>(uint64_t)INT64_MAX ? INT64_MIN : negative ? -(int64_t)n : (int64_t)n;
    return node(p,(Expr){.op=LITERAL,.at=t,.value=v});
}
static int expression(Program *p,Function *f,int min,int depth) {
    Token t=p->tok;
    if(depth>DEPTH) fail_at(p,t,-50);
    int lhs;
    if(t.kind==2) lhs=literal(p,0);
    else if(t.kind=='(') {
        advance(p);
        lhs=expression(p,f,1,depth+1);
        take(p,')');
    } else if(t.kind=='-' || t.kind=='+') {
        advance(p);
        if(t.kind=='-' && p->tok.kind==2) lhs=literal(p,1);
        else {
            lhs=expression(p,f,30,depth+1);
            if(t.kind=='-') lhs=node(p,(Expr){.op=NEGATE,.at=t,.left=lhs});
        }
    } else if(t.kind==1) {
        advance(p);
        int slot=lookup(p,f,t);
        if(p->tok.kind=='(') {
            if(slot>=0) fail_at(p,t,-53);
            advance(p);
            Expr call={.op=CALL,.at=t};
            if(p->tok.kind!=')') for(;;) {
                if(call.argc==ARGS) fail_at(p,p->tok,-50);
                call.args[call.argc++]=expression(p,f,1,depth+1);
                if(p->tok.kind!=',') break;
                advance(p);
            }
            take(p,')');
            lhs=node(p,call);
        } else {
            if(slot<0) fail_at(p,t,-53);
            lhs=node(p,(Expr){.op=NAME,.at=t,.slot=slot});
        }
    } else fail_at(p,t,-40);
    for(;;) {
        t=p->tok;
        int power=(int)seed_infix_power(t.kind);
        if(power<min) return lhs;
        advance(p);
        int rhs=expression(p,f,power+1,depth+1);
        lhs=node(p,(Expr){.op=t.kind=='+'?ADD:t.kind=='-'?SUB:MUL,.at=t,.left=lhs,.right=rhs});
    }
}

enum LocalToken { INT_TYPE=131, FIXED=133, LET, VAL, MUT, AS, SET };

static void local_statement(Program *p, Function *f) {
    int kw=p->tok.kind;
    advance(p);
    int typed=kw==INT_TYPE;
    if(!typed && kw!=SET) {
        if(p->tok.kind==MUT) {
            Token mut=take(p,MUT);
            if(kw==VAL)
                fprintf(stderr,"{\"warning\":\"redundant_mut\",\"start\":%zu,\"end\":%zu}\n",mut.start,mut.end);
        }
        if(p->tok.kind==INT_TYPE) {
            typed=1;
            advance(p);
        }
    }
    Token name=take(p,1);
    if(!typed && kw!=SET && (p->tok.kind==':' || p->tok.kind==AS)) {
        advance(p);
        take(p,INT_TYPE);
    }
    int old=lookup(p,f,name);
    int mode=(int)seed_binding_mode(kw,old<0 ? 0 : f->mode[old]);
    if(mode<0) fail_at(p,name,mode);
    take(p,'=');
    // Parse against the previous environment. Both shadowing and explicit
    // replacement create a fresh SSA version after evaluating the RHS.
    int init=expression(p,f,1,0);
    take(p,';');
    bind_slot(p,f,name,init,mode);
}

static void declaration(Program *p) {
    if(p->nf==FUNCTIONS) fail_at(p,p->tok,-50);
    int visible=p->tok.kind==128;
    if(visible) advance(p);
    take(p,129);
    Function *f=&p->fn[p->nf];
    f->name=p->tok;
    if(p->tok.kind==130 && visible) p->entry=p->nf;
    else if(p->tok.kind!=1) fail_at(p,p->tok,-40);
    for(int i=0;i<p->nf;i++) if(same(p,f->name,p->fn[i].name)) fail_at(p,f->name,-51);
    p->nf++;
    advance(p);
    take(p,'(');
    if(p->tok.kind!=')') for(;;) {
        if(f->count==ARGS) fail_at(p,p->tok,-50);
        take(p,131);
        bind_slot(p,f,take(p,1),-1,1);
        if(p->tok.kind!=',') break;
        advance(p);
    }
    f->arity=f->count;
    if(f->name.kind==130 && f->arity) fail_at(p,f->name,-54);
    take(p,')'); take(p,':'); take(p,131); take(p,'{');
    while(p->tok.kind==FIXED || p->tok.kind==LET || p->tok.kind==VAL ||
          p->tok.kind=='@' || p->tok.kind==INT_TYPE || p->tok.kind==SET)
        local_statement(p,f);
    take(p,132);
    f->result=expression(p,f,1,0);
    take(p,';'); take(p,'}');
}

// Resolve every call, including those inside unused functions.
static void resolve_calls(Program *p) {
    for(int i=0;i<p->used;i++) {
        Expr *e=&p->nodes[i];
        if(e->op!=CALL) continue;
        int j=0;
        while(j<p->nf && !same(p,e->at,p->fn[j].name)) j++;
        if(j==p->nf) fail_at(p,e->at,-53);
        if(e->argc!=p->fn[j].arity) fail_at(p,e->at,-54);
        e->slot=j;
    }
}
static int64_t invoke(Program *,int,int64_t *,int);
static int64_t evaluate(Program *p,int index,int64_t *slots,int depth) {
    const Expr *e=&p->nodes[index];
    if(depth>DEPTH || --p->fuel<0) fail_at(p,e->at,-50);
    if(e->op==LITERAL) return e->value;
    if(e->op==NAME) return slots[e->slot];
    if(e->op==CALL) {
        int64_t args[ARGS];
        for(int i=0;i<e->argc;i++) args[i]=evaluate(p,e->args[i],slots,depth+1);
        return invoke(p,e->slot,args,depth+1);
    }
    int64_t a=evaluate(p,e->left,slots,depth+1), v;
    if(e->op==NEGATE) {
        if(a==INT64_MIN) fail_at(p,e->at,-52);
        return -a;
    }
    int64_t b=evaluate(p,e->right,slots,depth+1);
    int overflow=e->op==ADD ? __builtin_add_overflow(a,b,&v) :
                 e->op==SUB ? __builtin_sub_overflow(a,b,&v) :
                              __builtin_mul_overflow(a,b,&v);
    if(overflow) fail_at(p,e->at,-52);
    return v;
}
static int64_t invoke(Program *p,int id,int64_t *args,int depth) {
    Function *f=&p->fn[id];
    if(f->visiting) fail_at(p,f->name,-55);
    f->visiting=1;
    int64_t slots[SLOTS];
    for(int i=0;i<f->arity;i++) slots[i]=args[i];
    for(int i=f->arity;i<f->count;i++) slots[i]=evaluate(p,f->init[i],slots,depth);
    int64_t v=evaluate(p,f->result,slots,depth);
    f->visiting=0;
    return v;
}

enum EmitEvent {
    PRELUDE, BEGIN_FN, ARGUMENT, BODY, CONSTANT, PLUS, MINUS, TIMES,
    BEGIN_CALL, END_CALL, RETURN_VALUE, ENTRY
};

static void emit(Program *p,enum EmitEvent op,int64_t a,int64_t b,int64_t c) {
    if(seed_emit_llvm(op,a,b,c)!=0) fail_at(p,p->tok,-56);
}

// Each function owns one contiguous postorder slice, ending at its
// result. Parameters use v0..v7. Local names alias their initializer's
// existing SSA value, so referencing one twice never repeats a call.
static void lower_module(Program *p) {
    static int ref[NODES];
    int cursor=0;
    emit(p,PRELUDE,0,0,0);
    for(int id=0;id<p->nf;id++) {
        const Function *f=&p->fn[id];
        emit(p,BEGIN_FN,id,0,0);
        for(int j=0;j<f->arity;j++) emit(p,ARGUMENT,j,j,0);
        emit(p,BODY,0,0,0);
        for(;cursor<=f->result;cursor++) {
            const Expr *e=&p->nodes[cursor];
            int dst=ref[cursor]=ARGS+cursor;
            switch(e->op) {
            case LITERAL: emit(p,CONSTANT,dst,e->value,0); break;
            case NAME:
                ref[cursor]=e->slot<f->arity ? e->slot : ref[f->init[e->slot]];
                break;
            case NEGATE: emit(p,MINUS,dst,-1,ref[e->left]); break;
            case ADD: case SUB: case MUL:
                emit(p,e->op==ADD?PLUS:e->op==SUB?MINUS:TIMES,
                     dst,ref[e->left],ref[e->right]);
                break;
            case CALL:
                emit(p,BEGIN_CALL,dst,e->slot,0);
                for(int j=0;j<e->argc;j++) emit(p,ARGUMENT,ref[e->args[j]],j,0);
                emit(p,END_CALL,0,0,0);
                break;
            }
        }
        emit(p,RETURN_VALUE,ref[f->result],0,0);
    }
    emit(p,ENTRY,p->entry,0,0);
    if(publish_module()!=0) fail_at(p,p->tok,-56);
}

static int program(Source src,int sleb) {
    static Program arena;
    Program *p=&arena;
    p->src=src; p->entry=-1; p->fuel=WORK;
    if(setjmp(p->escape)) return EXIT_FAILURE;
    advance(p);
    while(p->tok.kind!=3) declaration(p);
    if(p->entry<0) fail_at(p,p->tok,-40);
    resolve_calls(p);
    int64_t value=invoke(p,p->entry,NULL,0);
    if(sleb) {
        unsigned char bytes[10];
        size_t len=0;
        for(;;) {
            if(len==10) fail_at(p,p->tok,-44);
            int64_t group=seed_sleb_group(value);
            if(group<0 || group>255) fail_at(p,p->tok,-44);
            bytes[len++]=(unsigned char)group;
            if(group<128) break;
            value=seed_sleb_tail(value);
        }
        if(fwrite(bytes,1,len,stdout)!=len) return EXIT_FAILURE;
    } else lower_module(p);
    return fflush(stdout)==0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
