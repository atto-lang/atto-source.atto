// Stage 0 storage adapter. Tokens borrow the immutable source. AST children
// are indices into a monotonic arena and always precede their parents.
#include <inttypes.h>
#include <string.h>
#include <setjmp.h>
#include "seed_core.h"

extern int publish_module(void);
extern int emit_identifier(const unsigned char *,size_t);
extern int64_t seed_emit_llvm(int64_t,int64_t,int64_t,int64_t);
typedef enum { PROGRAM, COMPILE, LIBRARY, SLEB, TRACE } Output;

enum { FUNCTIONS=64, BINDINGS=64, MAX_ARRAY=64, EXTRA_CELLS=384,
       SLOTS=BINDINGS+EXTRA_CELLS, ARGS=8, CORE=sizeof(core_names)/sizeof(core_names[0])-1, MODULES=64, PARTS=8, NODES=8192, DEPTH=96, WORK=100000, BLOCKS=32 };
typedef enum { LITERAL, NAME, NEGATE, ADD, SUB, MUL, QUOTIENT, REMAINDER, CALL, POSITIVE, COMPARE, BRANCH, ALTERNATE, CHOOSE, LOOP_HEAD, LOOP_TEST, LOOP_RESULT, INIT, WRITE, STMT_IF, STMT_ELSE, END_IF, STOP, AGAIN, EARLY, DEAD_END, ELEMENT, PUT, REDUCE, BYTE_LITERAL, BYTE_LENGTH, BYTE_READ, BYTE_REF, ASHR, REGION_OP, EXCLUSIVE_OR } Op;
typedef enum { INFER, I64, BOOL, BYTES, REGION, BUFFER, SHARED_VIEW, EXCLUSIVE_VIEW } Type;
// Region instructions have up to two signed scalar inputs, one descriptor
// slot and (for a view) one destination descriptor. No guest pointers.
enum RegionAction { MAKE=1, RESIZE, SIZE, PEEK, POKE, READ_BYTE, WRITE_BYTE, SLICE };
enum { REGION_CAP=4096 };
typedef struct { int64_t length, start; } Descriptor;
typedef struct {
    unsigned char bytes[REGION_CAP];
    Descriptor descriptors[SLOTS];
} RegionFrame;
enum { BOOL_TYPE=139, TRUE_K, FALSE_K, IF_K, THEN_K, ELSE_K, FI_K,
       IFNOT_K, EQ_K, NE_K, LE_K, GE_K, UNLESS_K, WHILE_K, BREAK_K, CONTINUE_K, DO_K, AND_K, OR_K, XOR_K, ASHR_K };
typedef struct {
    Op op;
    Type type;
    Token at;
    int left, right, slot, statement, argc, args[ARGS];
    int64_t value;
} Expr;
typedef struct {
    int module, exported;
    Token name, names[SLOTS];
    int arity, count, extra, init[SLOTS], mode[SLOTS], result;
    Type types[SLOTS], returns;
    int shape[SLOTS], owner[SLOTS], writable[SLOTS], has_arena;
    int first, hidden[SLOTS], length[SLOTS], offset[SLOTS];
} Function;
typedef struct {
    Token name, fields[BINDINGS];
    Type types[BINDINGS];
    int count;
} Shape;
// A file-local module. Its dotted name is flat: no prefix has to exist.
typedef struct {
    Token parts[PARTS];
    int count;
} Module;
typedef struct {
    Token aliases[CORE+1];
    Module modules[MODULES];
    int modules_used;
    int module, hosted, provider;
    Source views[ARGS];
    unsigned char data[LIMIT];
    size_t data_used;
    Source src;
    size_t cursor;
    Token tok;
    int nf, used, fuel, entry, call_depth;
    Shape shapes[BINDINGS];
    int shapes_used;
    Function fn[FUNCTIONS];
    Expr nodes[NODES];
    struct ScalarTrace *trace;
    RegionFrame *frame;
    int regions;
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
static int word(Program *p,Token t,const char *name) {
    return t.kind==1 && t.end-t.start==strlen(name) && !memcmp(p->src.bytes+t.start,name,strlen(name));
}
// The keyword table of atto-spec chapter 16. Shared and untrusted are contextual.
static const char *const reserved_words[]={
    "abstract","actor","arr","as","async","await","block","break","catch","cb","class","conforms",
    "const","continue","contract","cpu","def","default","defer","define","do","done","elif","else",
    "elseif","end","eq","extends","false","fi","finally","fnc","for","from","generator","gpu","if",
    "ifnot","impl","implements","import","interface","is","isoactor","let","loop","match",
    "matches","module","mut","namespace","nb","neq","new","nlex","null","obj","of","over","panic",
    "private","pub","quantum","raise","readch","recover","return","routine","rt","select","self",
    "spawn","static","struct","super","suspends","switch","then","throw","trait","trap",
    "true","try","type","typeof","types","unless","val","void","while","writech",
    "yield"
};
static void check_name(Program *p,Token t,int callable) {
    if(callable && (t.kind==DO_K || word(p,t,"done"))) return;
    for(size_t i=0;i<sizeof reserved_words/sizeof *reserved_words;i++)
        if(word(p,t,reserved_words[i])) fail_at(p,t,-40);
}

static int shape_id(Program *p,Token name) {
    for(int i=0;i<p->shapes_used;i++) if(same(p,p->shapes[i].name,name)) return i+1;
    return 0;
}
static int field_index(Program *p,Shape *s,Token t) {
    for(int i=0;i<s->count;i++) if(same(p,s->fields[i],t)) return i;
    return -1;
}
#ifdef REBUILT_FRONTEND
// The linked Atto scanner owns all tokenization in rebuilt program modes.
// Validate its packet before using an offset, including on diagnostic paths.
extern int64_t atto_scan_next__si_i(const unsigned char *,int64_t,int64_t);
static void advance(Program *p) {
    size_t cursor=p->cursor, limit=p->src.length;
    Token invalid={0,cursor,cursor};
    if(cursor>limit || limit>LIMIT) fail_at(p,invalid,-43);
    int64_t raw=atto_scan_next__si_i(p->src.bytes,(int64_t)limit,(int64_t)cursor);
    uint64_t packet=raw<0 ? 0-(uint64_t)raw : (uint64_t)raw;
    uint64_t bounds=packet/256;
    if(bounds/65537>limit) fail_at(p,invalid,-43);
    Token t={(int)(packet%256),(size_t)(bounds/65537),(size_t)(bounds%65537)};
    if(!t.kind || t.start<cursor || t.end<t.start || t.end>limit) fail_at(p,invalid,-43);
    if(raw<0) fail_at(p,t,-t.kind);
    if(t.kind==3 ? t.start!=limit : t.start==t.end) fail_at(p,invalid,-43);
    p->cursor=t.end;
    p->tok=t;
}
#else
static void advance(Program *p) {
    Token t=next_token(p->src,&p->cursor,1);
    while(t.kind=='/' && p->cursor<p->src.length && p->src.bytes[p->cursor]=='/') {
        int state=0;
        while(p->cursor<p->src.length) {
            size_t pos=p->cursor++;
            int b=p->src.bytes[pos];
            state=(int)seed_comment_step(state,b);
            if(state<0) fail_at(p,(Token){0,pos,pos+1},-1);
            if(b=='\n') break;
        }
        if(state) fail_at(p,(Token){0,p->cursor,p->cursor},-1);
        t=next_token(p->src,&p->cursor,1);
    }
    if(t.kind<0) fail_at(p,t,t.kind);
    if(t.kind=='^') {
        if(p->cursor>=p->src.length || p->src.bytes[p->cursor]!='^') fail_at(p,t,-1);
        t.kind=XOR_K;
        t.end=++p->cursor;
    }
    if(t.kind=='&' || t.kind=='|') {
        if(p->cursor>=p->src.length || p->src.bytes[p->cursor]!=t.kind) fail_at(p,t,-40);
        t.kind=t.kind=='&'?AND_K:OR_K;
        t.end=++p->cursor;
    }
    if((t.kind=='<' || t.kind=='>' || t.kind=='!' || t.kind=='=') &&
       p->cursor<p->src.length && p->src.bytes[p->cursor]=='=') {
        t.kind=t.kind=='<' ? LE_K : t.kind=='>' ? GE_K : t.kind=='!' ? NE_K : EQ_K;
        t.end=++p->cursor;
    }
    p->tok=t;
}
#endif
static Token take(Program *p,int k) {
    Token t=p->tok;
    if(t.kind!=k) fail_at(p,t,-40);
    advance(p);
    return t;
}

// Select only compiler-owned, hash-checked sources. Never fall back to disk.
static int module_alias(Program *p,Token name) {
    if(p->module && p->module<=CORE) return 0;
    for(int i=1;i<=CORE;i++)
        if(p->aliases[i].kind && same(p,name,p->aliases[i])) return i;
    return 0;
}
// `core.identity` names the unit core/identity. Returns 1 for a dotted name.
static int dotted_unit(char *name) {
    if(strncmp(name,"core.",5) && strncmp(name,"alloc.",6) && strncmp(name,"std.",4)) return 0;
    for(char *c=name;*c;c++) if(*c=='/') return 0;
    for(char *c=name;*c;c++) if(*c=='.') *c='/';
    return 1;
}
static void import_unit(Program *p) {
    advance(p);
    if(!word(p,p->tok,"module")) fail_at(p,p->tok,-62);
    advance(p);
    Token alias=take(p,1);
    check_name(p,alias,0);
    if(module_alias(p,alias)) fail_at(p,alias,-51);
    if(!word(p,p->tok,"from")) fail_at(p,p->tok,-62);
    const unsigned char *s=p->src.bytes;
    size_t n=p->src.length, i=p->cursor;
    while(i<n && strchr(" \t\r\n",s[i]) && s[i]) i++;
    if(i==n) fail_at(p,p->tok,-62);
    int quoted=s[i]=='"' || s[i]==39;
    unsigned char quote=quoted ? s[i++] : 0;
    size_t start=i;
    if(quoted) while(i<n && s[i]!=quote) i++;
    else while(i<n && s[i] && strchr("abcdefghijklmnopqrstuvwxyz0123456789_.",s[i])) i++;
    Token path={1,start,i};
    if(i==n || i-start>=96 || memchr(s+start,0,i-start)) fail_at(p,path,-62);
    char unit[96]={0};
    memcpy(unit,s+start,i-start);
    char *key=unit;
    int dotted=dotted_unit(unit);
    if(!quoted && !dotted) fail_at(p,path,-62);
    if(!strncmp(key,"atto.",5)) key+=5;
    size_t len=strlen(key);
    if(!dotted && len>5 && !strcmp(key+len-5,".atto")) key[len-5]=0;
    if(!strcmp(unit,"atto.runtime.actor")) fail_at(p,path,-66);
    if(!strncmp(key,"alloc/",6) && !p->provider) fail_at(p,path,-63);
    if(!strncmp(key,"std/",4) && !p->hosted) fail_at(p,path,-64);
    int id=0;
    for(int k=1;k<=CORE;k++) if(!strcmp(key,core_names[k])) id=k;
    if(id==BUFFER_MODULE && !p->provider) fail_at(p,path,-63);
    if(!id) fail_at(p,path,!strncmp(key,"std/",4)?-65:-62);
    if(p->aliases[id].kind) fail_at(p,alias,-51);
    p->aliases[id]=alias;
    p->cursor=i+quoted;
    advance(p);
    take(p,';');
}

// `foo.bar.f(` is a call through a module path. Consume the dotted names and
// return the last one, which is the member. Any other text stays unread.
static Token path_member(Program *p,int *dots) {
    size_t cursor=p->cursor;
    Token dot=p->tok, member={0};
    while(p->tok.kind=='.') {
        ++*dots;
        advance(p);
        member=p->tok;
        if(member.kind==DO_K) member.kind=1;
        if(member.kind!=1) break;
        advance(p);
    }
    if(member.kind==1 && p->tok.kind=='(') return member;
    p->cursor=cursor;
    p->tok=dot;
    return (Token){0};
}
// Find the module named by the path that starts at one offset and ends before
// its member. Module ids follow the core units. Zero means no such module.
static int find_module(Program *p,size_t at,Token member,Token *head) {
    Token parts[PARTS];
    int count=0;
    size_t cursor=p->cursor;
    Token saved=p->tok;
    p->cursor=at;
    advance(p);
    *head=p->tok;
    while(p->tok.start!=member.start && count<PARTS) {
        parts[count++]=take(p,1);
        take(p,'.');
    }
    int whole=p->tok.start==member.start;
    p->cursor=cursor;
    p->tok=saved;
    for(int m=0;whole && m<p->modules_used;m++) {
        int k=0;
        if(p->modules[m].count!=count) continue;
        while(k<count && same(p,parts[k],p->modules[m].parts[k])) k++;
        if(k==count) return CORE+1+m;
    }
    return 0;
}

static void assignment(Program *p,int update) {
    if(update && p->tok.kind=='<' && p->cursor<p->src.length && p->src.bytes[p->cursor]=='-') {
        p->cursor++;
        advance(p);
    } else take(p,'=');
}

static int node(Program *p, Expr e) {
    if(p->used==NODES) fail_at(p,e.at,-50);
    if(!e.type) e.type=I64;
    p->nodes[p->used]=e;
    return p->used++;
}
static int lookup(Program *p,Function *f,Token t) {
    for(int i=f->count-1;i>=0;i--) if(!f->hidden[i] && same(p,t,f->names[i])) return i;
    return -1;
}
// The word spellings are contextual. Leave them available for callable
// names and dotted members, and interpret them here only in infix position.
static int infix_kind(Program *p,Token t) {
    if(word(p,t,"and")) return AND_K;
    if(word(p,t,"or")) return OR_K;
    if(word(p,t,"xor")) return XOR_K;
    return t.kind;
}
static void bind_slot(Program *p,Function *f,Token t,int init,int mode) {
    if(infix_kind(p,t)!=t.kind || word(p,t,"not")) fail_at(p,t,-40);
    check_name(p,t,0);
    if(f->count>=SLOTS || f->count-f->extra>=BINDINGS) fail_at(p,t,-50);
    if(init<0 && lookup(p,f,t)>=0) fail_at(p,t,-51);
    f->mode[f->count]=mode;
    f->names[f->count]=t;
    f->init[f->count++]=init;
}
static int literal(Program *p,int negative) {
    Token t=take(p,2);
    int64_t n=0;
    for(size_t i=t.start;i<t.end;i++) {
        n=seed_decimal_step(n,p->src.bytes[i]-'0',negative);
        if(n>0) fail_at(p,t,-52);
    }
    int64_t v=negative ? n : -n;
    return node(p,(Expr){.op=LITERAL,.at=t,.value=v});
}
static int expression(Program *,Function *,int,int);
#include "regions.h"

static int reduction(Program *p,Token t) {
    const unsigned char *name=p->src.bytes+t.start;
    if(t.end-t.start==2 && !memcmp(name,"Or",2)) return OR_K;
    if(t.end-t.start==3 && !memcmp(name,"And",3)) return AND_K;
    if(t.end-t.start==3 && !memcmp(name,"Xor",3)) return XOR_K;
    return 0;
}
static int truth(Program *p,Token t,int value) {
    return node(p,(Expr){.op=LITERAL,.type=BOOL,.at=t,.value=value});
}
// Reuse conditional lowering so the evaluator and LLVM see the same lazy arms.
static int logical(Program *p,Function *f,Token t,int op,int lhs,int min,int depth) {
    if(op==XOR_K) {
        int rhs=expression(p,f,min,depth);
        t.kind=NE_K;
        return node(p,(Expr){.op=COMPARE,.at=t,.left=lhs,.right=rhs,.value=1});
    }
    t.kind=op==AND_K?IF_K:IFNOT_K;
    int br=node(p,(Expr){.op=BRANCH,.at=t,.left=lhs});
    int rhs=expression(p,f,min,depth);
    int mid=node(p,(Expr){.op=ALTERNATE,.at=t});
    int fallback=truth(p,t,op==OR_K);
    int join=node(p,(Expr){.op=CHOOSE,.at=t,.slot=lhs,.left=rhs,.right=fallback});
    p->nodes[br].slot=p->nodes[mid].slot=join;
    return join;
}
static int reduce_call(Program *p,Function *f,Token t,int op,int depth) {
    take(p,'(');
    if(p->tok.kind=='[') {
        advance(p);
        int value=op==AND_K;
        if(p->tok.kind!=']') for(;;) {
            int bit=p->tok.kind==TRUE_K;
            if(!bit && p->tok.kind!=FALSE_K) fail_at(p,p->tok,-58);
            advance(p);
            value=op==AND_K?(value && bit):op==OR_K?(value || bit):value^bit;
            if(p->tok.kind!=',') break;
            advance(p);
        }
        take(p,']'); take(p,')');
        return truth(p,t,value);
    }
    if(p->tok.kind==')') fail_at(p,t,-54);
    int lhs=expression(p,f,1,depth);
    Expr *arg=&p->nodes[lhs];
    if(p->tok.kind==')' && arg->op==NAME && f->length[arg->slot]) {
        advance(p);
        arg->op=REDUCE;
        arg->argc=f->length[arg->slot];
        arg->value=op;
        return lhs;
    }
    if(p->tok.kind!=',') fail_at(p,t,-54);
    while(p->tok.kind==',') {
        advance(p);
        lhs=logical(p,f,t,op,lhs,1,depth);
    }
    take(p,')');
    return lhs;
}
// Byte literals exist only in argument position. Store bytes independently
// of scalar frame slots and validate against the resolved signature later.
static int byte_literal(Program *p) {
    Token t=take(p,'[');
    int start=(int)p->data_used;
    if(p->tok.kind!=']') for(;;) {
        Token digit=take(p,2);
        unsigned v=0;
        for(size_t i=digit.start;i<digit.end;i++) {
            v=v*10+p->src.bytes[i]-'0';
            if(v>255) fail_at(p,digit,-58);
        }
        if(p->data_used>=LIMIT) fail_at(p,t,-50);
        p->data[p->data_used++]=(unsigned char)v;
        if(p->tok.kind!=',') break;
        advance(p);
    }
    take(p,']');
    return node(p,(Expr){.op=BYTE_LITERAL,.at=t,.slot=start,.argc=(int)p->data_used-start});
}
static int expression(Program *p,Function *f,int min,int depth) {
    Token t=p->tok;
    if(depth>DEPTH) fail_at(p,t,-50);
    int lhs;
    if(t.kind=='!' || word(p,t,"not")) {
        advance(p);
        int arg=expression(p,f,30,depth+1);
        int zero=truth(p,t,0);
        t.kind=EQ_K;
        lhs=node(p,(Expr){.op=COMPARE,.at=t,.left=arg,.right=zero});
    } else if(t.kind==2) lhs=literal(p,0);
    else if(t.kind==TRUE_K || t.kind==FALSE_K) {
        advance(p);
        lhs=node(p,(Expr){.op=LITERAL,.at=t,.type=BOOL,.value=t.kind==TRUE_K});
    } else if(t.kind==IF_K || t.kind==IFNOT_K || t.kind==UNLESS_K) {
        advance(p);
        int cond=expression(p,f,1,depth+1);
        take(p,THEN_K);
        int start=node(p,(Expr){.op=BRANCH,.at=t,.left=cond});
        int yes=expression(p,f,1,depth+1);
        take(p,ELSE_K);
        int mid=node(p,(Expr){.op=ALTERNATE,.at=t});
        int no=expression(p,f,1,depth+1);
        take(p,FI_K);
        lhs=node(p,(Expr){.op=CHOOSE,.at=t,.left=yes,.right=no,.slot=cond});
        p->nodes[start].slot=p->nodes[mid].slot=lhs;
    } else if(t.kind=='(') {
        advance(p);
        lhs=expression(p,f,1,depth+1);
        take(p,')');
    } else if(t.kind=='-' || t.kind=='+') {
        advance(p);
        if(t.kind=='-' && p->tok.kind==2) lhs=literal(p,1);
        else {
            lhs=expression(p,f,30,depth+1);
            lhs=node(p,(Expr){.op=t.kind=='-'?NEGATE:POSITIVE,.at=t,.left=lhs});
        }
    } else if(t.kind==1 || t.kind==DO_K) {
        advance(p);
        int slot=lookup(p,f,t);
        int module=p->module;
        int64_t path=0;
        if(slot>=0 && f->types[slot]>=REGION) {
            lhs=region_member(p,f,slot,depth,0);
            goto infix;
        }
        if(p->tok.kind=='.') {
            Token dot=p->tok;
            size_t cursor=p->cursor;
            int dots=0;
            Token member=path_member(p,&dots);
            // One dot after an import alias or Integer keeps its own rules.
            // The rest waits until all modules are known.
            if(member.kind && !(slot<0 && dots==1 && (module_alias(p,t) || word(p,t,"Integer")))) {
                path=-(int64_t)t.start-1;
                t=member;
            } else {
                p->cursor=cursor;
                p->tok=dot;
            }
        }
        if(path) module=0;
        else if(slot<0 && p->tok.kind=='.' && module_alias(p,t)) {
            module=module_alias(p,t);
            advance(p);
            t=take(p,1);
            if(p->tok.kind!='(') fail_at(p,t,-53);
        }
        if(!path && (!module || module>CORE) && p->tok.kind=='(' && reduction(p,t)) {
            if(slot>=0) fail_at(p,t,-53);
            lhs=reduce_call(p,f,t,reduction(p,t),depth+1);
        } else if(p->tok.kind=='.' && slot>=0 && f->types[slot]==BYTES) {
            advance(p);
            if(!word(p,p->tok,"length")) fail_at(p,p->tok,-53);
            advance(p);
            lhs=node(p,(Expr){.op=BYTE_LENGTH,.at=t,.slot=slot});
        } else if(p->tok.kind=='.' && slot>=0 && f->shape[slot]) {
            advance(p);
            Token key=take(p,1);
            int k=field_index(p,&p->shapes[f->shape[slot]-1],key);
            if(k<0) fail_at(p,key,-53);
            lhs=node(p,(Expr){.op=NAME,.at=key,.slot=slot+k,.value=1});
        } else if(p->tok.kind=='.') {
            if(slot>=0 || t.end-t.start!=7 || memcmp(p->src.bytes+t.start,"Integer",7))
                fail_at(p,t,-53);
            advance(p);
            Token member=take(p,1);
            if(member.end-member.start!=3 || memcmp(p->src.bytes+member.start,"rem",3))
                fail_at(p,member,-53);
            take(p,'(');
            int a=expression(p,f,1,depth+1);
            take(p,',');
            int b=expression(p,f,1,depth+1);
            take(p,')');
            lhs=node(p,(Expr){.op=REMAINDER,.at=member,.left=a,.right=b});
        } else if(p->tok.kind=='(') {
            if(slot>=0 && !path) fail_at(p,t,-53);
            advance(p);
            Expr call={.op=CALL,.at=t,.value=path?path:module};
            if(p->tok.kind!=')') for(;;) {
                if(call.argc==ARGS) fail_at(p,p->tok,-50);
                int arg=p->tok.kind=='['?byte_literal(p):expression(p,f,1,depth+1);
                Expr *item=&p->nodes[arg];
                if(item->op==NAME && f->types[item->slot]==BYTES) item->op=BYTE_REF;
                call.args[call.argc++]=arg;
                if(p->tok.kind!=',') break;
                advance(p);
            }
            take(p,')');
            lhs=node(p,call);
        } else {
            if(slot<0) fail_at(p,t,-53);
            if(p->tok.kind=='[') {
                if(!f->length[slot] && f->types[slot]!=BYTES) fail_at(p,t,-58);
                advance(p);
                int index=expression(p,f,1,depth+1);
                take(p,']');
                lhs=node(p,(Expr){.op=f->types[slot]==BYTES?BYTE_READ:ELEMENT,.at=t,.slot=slot,.left=index,.value=f->length[slot]});
            } else lhs=node(p,(Expr){.op=NAME,.at=t,.slot=slot});
        }
    } else fail_at(p,t,-40);
infix:
    for(;;) {
        t=p->tok;
        int kind=infix_kind(p,t);
        int power=(int)seed_infix_power(kind);
        if(power<min) return lhs;
        advance(p);
        if(kind==XOR_K && t.kind==1) {
            // The word is Boolean-only, like Xor(a,b). The punctuation
            // additionally admits two int operands after type resolution.
            lhs=logical(p,f,t,XOR_K,lhs,power+1,depth+1);
            continue;
        }
        t.kind=kind;
        if(t.kind==AND_K || t.kind==OR_K) {
            lhs=logical(p,f,t,t.kind,lhs,power+1,depth+1);
            continue;
        }
        int rhs=expression(p,f,power+1,depth+1);
        Op op;
        switch(kind) {
        case XOR_K: op=EXCLUSIVE_OR; break;
        case ASHR_K: op=ASHR; break;
        case '+': op=ADD; break;
        case '-': op=SUB; break;
        case '*': op=MUL; break;
        case '/': op=QUOTIENT; break;
        default: op=COMPARE; break;
        }
        lhs=node(p,(Expr){.op=op,.at=t,.left=lhs,.right=rhs});
    }
}

enum LocalToken { INT_TYPE=131, FIXED=133, LET, VAL, MUT, AS, SET };

static Type scalar_type(Program *p) {
    if(p->tok.kind==BOOL_TYPE) { advance(p); return BOOL; }
    take(p,INT_TYPE);
    return I64;
}

static void shape_declaration(Program *p) {
    if(!word(p,p->tok,"struct")) fail_at(p,p->tok,-40);
    advance(p);
    Token tag=take(p,1);
    check_name(p,tag,0);
    if(shape_id(p,tag) || word(p,tag,"Array")) fail_at(p,tag,-51);
    if(p->shapes_used==BINDINGS) fail_at(p,tag,-50);
    Shape *s=&p->shapes[p->shapes_used++];
    s->name=tag;
    take(p,AS);
    while(!word(p,p->tok,"end")) {
        if(s->count==BINDINGS) fail_at(p,p->tok,-50);
        Type type=scalar_type(p);
        Token key=take(p,1);
        check_name(p,key,0);
        if(field_index(p,s,key)>=0) fail_at(p,key,-51);
        s->types[s->count]=type;
        s->fields[s->count++]=key;
        take(p,';');
    }
    if(!s->count) fail_at(p,tag,-58);
    advance(p);
}

// Keep evaluation order separate from nominal field layout.
static void construct(Program *p,Function *f,int id,Token name,int mode) {
    Shape *s=&p->shapes[id-1];
    int base=f->count, roots[BINDINGS], order[BINDINGS], used=0, seen[BINDINGS]={0};
    if(s->count>SLOTS-base) fail_at(p,name,-50);
    if(shape_id(p,p->tok)!=id) fail_at(p,p->tok,-58);
    advance(p);
    take(p,'{');
    for(;;) {
        Token key=take(p,1);
        int k=field_index(p,s,key);
        if(k<0) fail_at(p,key,-53);
        if(seen[k]) fail_at(p,key,-51);
        seen[k]=1;
        order[used++]=k;
        take(p,':');
        roots[k]=expression(p,f,1,0);
        if(p->tok.kind!=',') break;
        advance(p);
    }
    if(used!=s->count) fail_at(p,name,-58);
    take(p,'}'); take(p,';');
    f->shape[base]=id;
    for(int k=0;k<used;k++) {
        bind_slot(p,f,name,roots[k],mode);
        f->hidden[base+k]=k!=0;
        f->types[base+k]=s->types[k];
    }
    for(int i=0;i<used;i++) {
        int k=order[i];
        node(p,(Expr){.op=INIT,.at=name,.slot=base+k,.left=roots[k]});
    }
}

static void local_statement(Program *p, Function *f) {
    int kw=p->tok.kind;
    advance(p);
    int array=0, shape=0, writable=kw==VAL;
    Type typed=kw==INT_TYPE ? I64 : kw==BOOL_TYPE ? BOOL : INFER;
    if(!typed && kw!=SET) {
        if(p->tok.kind==MUT) {
            writable=1;
            Token mut=take(p,MUT);
            if(kw==VAL)
                fprintf(stderr,"{\"warning\":\"redundant_mut\",\"start\":%zu,\"end\":%zu}\n",mut.start,mut.end);
        }
        Token tag=p->tok;
        if((shape=shape_id(p,tag))) advance(p);
        else if(tag.kind==1 && tag.end-tag.start==5 && !memcmp(p->src.bytes+tag.start,"Array",5)) {
            advance(p);
            take(p,'<');
            typed=scalar_type(p);
            take(p,'>');
            array=1;
        } else if(p->tok.kind==INT_TYPE || p->tok.kind==BOOL_TYPE) typed=scalar_type(p);
    }
    Token name=take(p,1);
    if(!typed && !shape && kw!=SET && (p->tok.kind==':' || p->tok.kind==AS)) {
        advance(p);
        typed=scalar_type(p);
    }
    int old=lookup(p,f,name);
    int mode=(int)seed_binding_mode(kw==BOOL_TYPE?INT_TYPE:kw,old<0 ? 0 : f->mode[old]);
    if(mode<0) fail_at(p,name,mode);
    if(kw==SET && (f->shape[old] || f->types[old]>=REGION)) fail_at(p,name,-58);
    if(kw==SET && (p->tok.kind=='[' || f->length[old])) {
        if(!f->length[old] || p->tok.kind!='[') fail_at(p,name,-58);
        advance(p);
        int index=expression(p,f,1,0);
        take(p,']'); assignment(p,1);
        int value=expression(p,f,1,0);
        take(p,';');
        node(p,(Expr){.op=PUT,.at=name,.slot=old,.left=index,.right=value});
        return;
    }
    // Scalar replacement requires a contiguous left arrow. Indexed writes
    // use their own grammar above and declarations still use '='.
    if(kw==SET && p->tok.kind!='<') fail_at(p,p->tok,-40);
    assignment(p,kw==SET);
    if(!typed && !shape && kw!=SET && region_binding(p,f,name,mode,writable)) return;
    if(shape) {
        construct(p,f,shape,name,mode);
        return;
    }
    if(array || p->tok.kind=='[') {
        if(kw==SET || (!array && typed)) fail_at(p,name,-58);
        take(p,'[');
        int items[MAX_ARRAY], count=0, base=f->count;
        if(p->tok.kind==']') fail_at(p,name,-58);
        // Resolve all initializers in the environment before the binding.
        for(;;) {
            if(count>=MAX_ARRAY || base+count>=SLOTS) fail_at(p,name,-50);
            items[count++]=expression(p,f,1,0);
            if(p->tok.kind!=',') break;
            advance(p);
        }
        take(p,']'); take(p,';');
        // The first element consumes the binding slot. Charge only
        // subsequent elements to the independent per-frame array budget.
        if(count-1>EXTRA_CELLS-f->extra) fail_at(p,name,-50);
        f->length[base]=count;
        for(int i=0;i<count;i++) {
            int slot=base+i;
            if(i) f->extra++;
            bind_slot(p,f,name,items[i],mode);
            f->types[slot]=typed;
            f->hidden[slot]=i!=0;
            f->offset[slot]=i;
            node(p,(Expr){.op=INIT,.at=name,.slot=slot,.left=items[i]});
        }
        return;
    }
    // A declaration sees the previous environment. A set writes only
    // after evaluation, and never installs a new lexical name.
    int init=expression(p,f,1,0);
    take(p,';');
    if(kw==SET) {
        node(p,(Expr){.op=WRITE,.at=name,.slot=old,.left=init});
        return;
    }
    bind_slot(p,f,name,init,mode);
    f->types[f->count-1]=typed;
    node(p,(Expr){.op=INIT,.at=name,.slot=f->count-1,.left=init});
}

// Statements are interleaved with postorder expression trees. Jump targets
// are patched once, after parsing each block. A loop index is lexical.
static int statements(Program *p,Function *f,int depth,int loop) {
    if(depth>BLOCKS) fail_at(p,p->tok,-50);
    int first=f->count, returns=0;
    for(;;) {
        Token t=p->tok;
        if(t.kind==WHILE_K) {
            advance(p);
            int head=node(p,(Expr){.op=LOOP_HEAD,.at=t,.slot=depth});
            int cond=expression(p,f,1,0);
            node(p,(Expr){.op=LOOP_TEST,.at=t,.left=cond,.slot=head});
            int has_do=p->tok.kind==DO_K;
            if(has_do) advance(p);
            int braces=p->tok.kind=='{';
            if(braces || !has_do) take(p,'{');
            statements(p,f,depth+1,head);
            if(braces) take(p,'}');
            else {
                if(!word(p,p->tok,"done")) fail_at(p,p->tok,-40);
                advance(p);
            }
            int end=node(p,(Expr){.op=LOOP_RESULT,.at=t,.slot=head});
            p->nodes[head].right=end;
        } else if(t.kind==IF_K || t.kind==IFNOT_K || t.kind==UNLESS_K) {
            advance(p);
            int cond=expression(p,f,1,0);
            int br=node(p,(Expr){.op=STMT_IF,.at=t,.left=cond});
            int braces=p->tok.kind=='{';
            // The older canonical core sources also spell the statement
            // delimiter '; do'. A separator is legal only before 'do'.
            if(p->tok.kind==';') { advance(p); take(p,DO_K); }
            else take(p,braces?'{':p->tok.kind==THEN_K?THEN_K:DO_K);
            int yes=statements(p,f,depth+1,loop), no=0;
            if(braces) take(p,'}');
            int mid=node(p,(Expr){.op=STMT_ELSE,.at=t,.slot=br});
            p->nodes[br].right=mid;
            if(p->tok.kind==ELSE_K) {
                advance(p);
                if(braces) take(p,'{');
                no=statements(p,f,depth+1,loop);
                if(braces) take(p,'}');
            }
            if(!braces) take(p,FI_K);
            int end=node(p,(Expr){.op=END_IF,.at=t,.slot=br});
            p->nodes[mid].right=end;
            returns=(int)seed_return_flow(returns,yes,no);
        } else if(depth && t.kind==132) {
            advance(p);
            int value=expression(p,f,1,0);
            take(p,';');
            node(p,(Expr){.op=EARLY,.at=t,.left=value});
            returns=1;
        } else if(t.kind==BREAK_K || t.kind==CONTINUE_K) {
            if(loop<0) fail_at(p,t,-59);
            advance(p);
            take(p,';');
            node(p,(Expr){.op=t.kind==BREAK_K?STOP:AGAIN,.at=t,.slot=loop});
        } else if(t.kind==1 && lookup(p,f,t)>=0 && f->types[lookup(p,f,t)]>=REGION) {
            int slot=lookup(p,f,t);
            advance(p);
            region_member(p,f,slot,0,1);
            take(p,';');
        } else if(t.kind==FIXED || t.kind==LET || t.kind==VAL ||
                  t.kind==BOOL_TYPE || t.kind=='@' || t.kind==INT_TYPE || t.kind==SET) {
            local_statement(p,f);
        } else break;
    }
    if(depth) for(int i=first;i<f->count;i++) f->hidden[i]=1;
    return returns;
}

static void declaration(Program *p) {
    if(p->nf==FUNCTIONS) fail_at(p,p->tok,-50);
    int visible=p->tok.kind==128;
    if(visible) advance(p);
    take(p,129);
    Function *f=&p->fn[p->nf];
    f->module=p->module;
    f->exported=visible;
    f->name=p->tok;
    check_name(p,f->name,1);
    if(reduction(p,f->name)) fail_at(p,f->name,-51);
    if(p->tok.kind==130 && visible && !p->module) p->entry=p->nf;
    else if(p->tok.kind!=1 && p->tok.kind!=DO_K) fail_at(p,p->tok,-40);
    for(int i=0;i<p->nf;i++) if(p->fn[i].module==p->module && same(p,f->name,p->fn[i].name)) fail_at(p,f->name,-51);
    p->nf++;
    advance(p);
    take(p,'(');
    if(p->tok.kind!=')') for(;;) {
        if(f->count==ARGS) fail_at(p,p->tok,-50);
        if(p->tok.kind==1 && !word(p,p->tok,"Array")) {
            Token name=take(p,1);
            take(p,':');
            f->types[f->count]=scalar_type(p);
            bind_slot(p,f,name,-1,1);
        } else {
            if(word(p,p->tok,"Array")) {
                advance(p); take(p,'<');
                if(!word(p,p->tok,"byte")) fail_at(p,p->tok,-58);
                advance(p); take(p,'>');
                f->types[f->count]=BYTES;
            } else f->types[f->count]=scalar_type(p);
            bind_slot(p,f,take(p,1),-1,1);
        }
        if(p->tok.kind!=',') break;
        advance(p);
    }
    f->arity=f->count;
    if(f->name.kind==130 && f->arity) fail_at(p,f->name,-54);
    take(p,')');
    if(p->tok.kind=='-' && p->cursor<p->src.length && p->src.bytes[p->cursor]=='>') {
        p->cursor++;
        advance(p);
    } else take(p,':');
    f->returns=scalar_type(p);
    if(f->name.kind==130 && f->returns!=I64) fail_at(p,f->name,-58);
    take(p,'{');
    f->first=p->used;
    // Loops never prove a function total. A conditional needs both arms.
    if(statements(p,f,0,-1) && p->tok.kind=='}') {
        f->result=node(p,(Expr){.op=DEAD_END,.at=p->tok,.type=f->returns});
        advance(p);
        return;
    }
    take(p,132);
    f->result=expression(p,f,1,0);
    take(p,';'); take(p,'}');
}

static int member(Program *p,int module,Token name) {
    for(int j=0;j<p->nf;j++) if(p->fn[j].module==module && same(p,name,p->fn[j].name)) return j;
    return -1;
}
// Resolve every call, including those inside unused functions. A negative
// value is the source offset of a module path.
static void resolve_calls(Program *p) {
    for(int id=0;id<p->nf;id++) {
        Function *f=&p->fn[id];
        int end=id+1<p->nf ? p->fn[id+1].first : p->used;
        for(int i=f->first;i<end;i++) {
            Expr *e=&p->nodes[i];
            if(e->op!=CALL) continue;
            int module=(int)e->value;
            if(e->value<0) {
                Token head;
                module=find_module(p,(size_t)(-e->value-1),e->at,&head);
                if(!module) fail_at(p,e->at,-53);
                for(int k=0;k<f->count;k++) if(same(p,head,f->names[k])) fail_at(p,head,-67);
            }
            int j=member(p,module,e->at);
            // A module member sees its siblings first, then the file.
            if(j<0 && module>CORE && e->value>=0) j=member(p,0,e->at);
            if(j<0) fail_at(p,e->at,-53);
            int target=p->fn[j].module;
            if(target && !p->fn[j].exported && (target<=CORE || target!=f->module)) fail_at(p,e->at,-53);
            if(e->argc!=p->fn[j].arity) fail_at(p,e->at,-54);
            e->slot=j;
        }
    }
}
// define [pub] module foo.bar as ... end, or the same with braces.
static void module_declaration(Program *p) {
    if(p->tok.kind==128) advance(p);
    if(!word(p,p->tok,"module")) fail_at(p,p->tok,-40);
    advance(p);
    if(p->modules_used==MODULES) fail_at(p,p->tok,-50);
    Module *m=&p->modules[p->modules_used];
    Token name=p->tok;
    for(;;) {
        if(m->count==PARTS) fail_at(p,name,-50);
        check_name(p,p->tok,0);
        m->parts[m->count++]=take(p,1);
        if(p->tok.kind!='.') break;
        advance(p);
    }
    if(m->count==1 && (word(p,name,"Integer") || module_alias(p,name))) fail_at(p,name,-51);
    for(int i=0;i<p->modules_used;i++) {
        int k=0;
        while(k<m->count && k<p->modules[i].count && same(p,m->parts[k],p->modules[i].parts[k])) k++;
        if(k==m->count && k==p->modules[i].count) fail_at(p,name,-51);
    }
    int braced=p->tok.kind=='{';
    if(braced) advance(p);
    else take(p,AS);
    p->module=CORE+1+p->modules_used++;
    while(braced ? p->tok.kind!='}' : !word(p,p->tok,"end")) declaration(p);
    p->module=0;
    advance(p);
}
// Independent of evaluation: visit every expression, including both
// conditional arms and unused functions. All signatures are now resolved.
static void check_types(Program *p) {
    Expr *n=p->nodes;
    int cursor=0;
    for(int id=0;id<p->nf;id++) {
        Function *f=&p->fn[id];
        for(int j=f->arity;j<=f->count;j++) {
            int root=j==f->count ? f->result : f->init[j];
            for(;cursor<=root;cursor++) {
                Expr *e=&n[cursor];
                int type=e->type;
                switch(e->op) {
                case REGION_OP:
                    if((e->left>=0 && n[e->left].type!=I64) ||
                       (e->right>=0 && n[e->right].type!=I64)) fail_at(p,e->at,-58);
                    continue;
                case BYTE_LITERAL: case BYTE_REF:
                    e->type=BYTES;
                    continue;
                case BYTE_LENGTH: break;
                case BYTE_READ:
                    if(n[e->left].type!=I64) fail_at(p,e->at,-58);
                    break;
                case NAME:
                    if(f->length[e->slot] || (f->shape[e->slot] && !e->value)) fail_at(p,e->at,-58);
                    type=f->types[e->slot]; break;
                case ELEMENT: case PUT:
                    if(n[e->left].type!=I64) fail_at(p,e->at,-58);
                    type=f->types[e->slot];
                    if(e->op==PUT && n[e->right].type!=(Type)type) fail_at(p,e->at,-58);
                    break;
                case REDUCE:
                    if(f->types[e->slot]!=BOOL) fail_at(p,e->at,-58);
                    type=BOOL;
                    break;
                case NEGATE: case POSITIVE:
                    if(n[e->left].type!=I64) fail_at(p,e->at,-58);
                    break;
                case ADD: case SUB: case MUL: case QUOTIENT: case REMAINDER: case ASHR: case EXCLUSIVE_OR: case COMPARE:
                    if(e->op==COMPARE && e->value && n[e->left].type!=BOOL) fail_at(p,e->at,-58);
                    type=(int)seed_binary_type(e->op==REMAINDER?'/':e->at.kind,n[e->left].type,n[e->right].type);
                    break;
                case LOOP_TEST: case STMT_IF:
                    if(n[e->left].type!=BOOL) fail_at(p,e->at,-58);
                    break;
                case EARLY:
                    if(n[e->left].type!=f->returns) fail_at(p,e->at,-58);
                    break;
                case DEAD_END: break;
                case WRITE:
                    if(n[e->left].type!=f->types[e->slot]) fail_at(p,e->at,-58);
                    break;
                case INIT: case STMT_ELSE: case END_IF: case STOP: case AGAIN: break;
                case CHOOSE:
                    type=(int)seed_arm_type(n[e->slot].type,n[e->left].type,n[e->right].type);
                    break;
                case CALL: {
                    Function *callee=&p->fn[e->slot];
                    for(int k=0;k<e->argc;k++)
                        if(n[e->args[k]].type!=callee->types[k]) fail_at(p,e->at,-58);
                    type=callee->returns;
                    break;
                }
                case LOOP_HEAD: case LOOP_RESULT: case LITERAL: case BRANCH: case ALTERNATE: break;
                }
                if(type!=I64 && type!=BOOL) fail_at(p,e->at,-58);
                e->type=(Type)type;
            }
            Type want=j==f->count ? f->returns : f->types[j];
            if(j<f->count && f->offset[j]) want=f->types[j-f->offset[j]];
            if(want && want!=n[root].type) fail_at(p,n[root].at,-58);
            if(j<f->count) f->types[j]=n[root].type;
        }
    }
}

#include "scalar_trace.h"
static int64_t invoke(Program *,int,int64_t *);
static int64_t eval_node(Program *,int,int64_t *,int);
static int64_t evaluate(Program *p,int index,int64_t *slots,int depth) {
    int64_t v=eval_node(p,index,slots,depth);
    if(p->trace) {
        ScalarTrace *log=p->trace;
        if(log->count==NODES) fail_at(p,p->nodes[index].at,-50);
        log->order[log->count++]=index;
        log->values[index]=v;
    }
    return v;
}

static int64_t eval_node(Program *p,int index,int64_t *slots,int depth) {
    const Expr *e=&p->nodes[index];
    if(depth>DEPTH || --p->fuel<0) fail_at(p,e->at,-50);
    if(e->op==LITERAL) return e->value;
    if(e->op==NAME) return slots[e->slot];
    if(e->op==REGION_OP) {
        int64_t a=e->left<0?0:evaluate(p,e->left,slots,depth+1);
        int64_t b=e->right<0?0:evaluate(p,e->right,slots,depth+1);
        return region_apply(p,e,a,b);
    }
    if(e->op==BYTE_LENGTH) return (int64_t)p->views[e->slot].length;
    if(e->op==BYTE_READ) {
        int64_t at=evaluate(p,e->left,slots,depth+1);
        Source view=p->views[e->slot];
        if(at<0 || (uint64_t)at>=view.length) fail_at(p,e->at,-61);
        return view.bytes[at];
    }
    if(e->op==ELEMENT) {
        int64_t index=evaluate(p,e->left,slots,depth+1);
        if(index<0 || index>=e->value) fail_at(p,e->at,-61);
        return slots[e->slot+index];
    }
    if(e->op==REDUCE) {
        int v=e->value==AND_K;
        for(int i=0;i<e->argc;i++) {
            int bit=(int)slots[e->slot+i];
            v=e->value==AND_K?(v && bit):e->value==OR_K?(v || bit):v^bit;
        }
        return v;
    }
    if(e->op==CALL) {
        int64_t args[ARGS]={0};
        Source next[ARGS]={0}, saved[ARGS];
        // Evaluate every argument in the caller's environment.
        for(int i=0;i<e->argc;i++) {
            const Expr *a=&p->nodes[e->args[i]];
            if(a->op==BYTE_LITERAL) next[i]=(Source){p->data+a->slot,(size_t)a->argc};
            else if(a->op==BYTE_REF) next[i]=p->views[a->slot];
            else args[i]=evaluate(p,e->args[i],slots,depth+1);
        }
        memcpy(saved,p->views,sizeof saved);
        memcpy(p->views,next,sizeof next);
        int64_t result=invoke(p,e->slot,args);
        memcpy(p->views,saved,sizeof saved);
        return result;
    }
    if(e->op==CHOOSE) {
        int yes=evaluate(p,e->slot,slots,depth+1)!=0;
        if(e->at.kind!=IF_K) yes=!yes;
        return evaluate(p,yes?e->left:e->right,slots,depth+1);
    }
    int64_t a=evaluate(p,e->left,slots,depth+1), v;
    if(e->op==POSITIVE) return a;
    if(e->op==NEGATE) {
        if(a==INT64_MIN) fail_at(p,e->at,-52);
        return -a;
    }
    int64_t b=evaluate(p,e->right,slots,depth+1);
    if(e->op==COMPARE) {
        switch(e->at.kind) {
        case EQ_K: return a==b;
        case NE_K: return a!=b;
        case '<': return a<b;
        case '>': return a>b;
        case LE_K: return a<=b;
        case GE_K: return a>=b;
        default: fail_at(p,e->at,-58);
        }
    }
    if(e->op==EXCLUSIVE_OR) return a^b;
    if(e->op==ASHR) {
        if(b<0 || b>=64) fail_at(p,e->at,-68);
        // Shift only unsigned nonnegative magnitudes, even for INT64_MIN.
        return a<0 ? -1-(int64_t)((uint64_t)(-1-a)>>b) : (int64_t)((uint64_t)a>>b);
    }
    if(e->op==QUOTIENT || e->op==REMAINDER) {
        if(!b) fail_at(p,e->at,-60);
        if(a==INT64_MIN && b==-1) {
            if(e->op==REMAINDER) return 0;
            fail_at(p,e->at,-52);
        }
        return e->op==QUOTIENT ? a/b : a%b;
    }
    int overflow=e->op==ADD ? __builtin_add_overflow(a,b,&v) :
                 e->op==SUB ? __builtin_sub_overflow(a,b,&v) :
                              __builtin_mul_overflow(a,b,&v);
    if(overflow) fail_at(p,e->at,-52);
    return v;
}
static int64_t invoke(Program *p,int id,int64_t *args) {
    Function *f=&p->fn[id];
    // Count active calls independently of expression nesting. Main starts at zero.
    if(p->call_depth>seed_call_limit()) fail_at(p,f->name,-55);
    p->call_depth++;
    RegionFrame frame, *parent=p->frame;
    if(f->has_arena) p->frame=&frame;
    int64_t slots[SLOTS];
    for(int i=0;i<f->arity;i++) slots[i]=args[i];
    int counts[BLOCKS]={0};
    int result=f->result;
    for(int pc=f->first;pc<f->result;pc++) {
        const Expr *e=&p->nodes[pc];
        if(--p->fuel<0) fail_at(p,e->at,-50);
        switch(e->op) {
        case REGION_OP:
            if(e->statement) (void)evaluate(p,pc,slots,0);
            break;
        case INIT: case WRITE:
            slots[e->slot]=evaluate(p,e->left,slots,0);
            break;
        case EARLY: result=e->left; goto finish;
        case PUT: {
            int64_t index=evaluate(p,e->left,slots,0);
            int64_t value=evaluate(p,e->right,slots,0);
            if(index<0 || index>=f->length[e->slot]) fail_at(p,e->at,-61);
            slots[e->slot+index]=value;
            break;
        }
        case LOOP_HEAD: counts[e->slot]=0; break;
        case LOOP_TEST: {
            const Expr *head=&p->nodes[e->slot];
            int ok=(int)seed_loop_admit(evaluate(p,e->left,slots,0),counts[head->slot]);
            if(ok<0) fail_at(p,e->at,ok);
            if(!ok) pc=head->right;
            else counts[head->slot]++;
            break;
        }
        case STOP: pc=p->nodes[e->slot].right; break;
        case AGAIN: case LOOP_RESULT: pc=e->slot; break;
        case STMT_IF:
            if((evaluate(p,e->left,slots,0)!=0)==(e->at.kind!=IF_K)) pc=e->right;
            break;
        case STMT_ELSE: pc=e->right; break;
        default: break; // Expressions run only through their statement roots.
        }
    }
finish:
    if(p->nodes[result].op==DEAD_END) fail_at(p,f->name,-40);
    int64_t v=evaluate(p,result,slots,0);
    p->frame=parent;
    p->call_depth--;
    return v;
}

enum EmitEvent {
    PRELUDE, BEGIN_FN, ARGUMENT, BODY, CONSTANT, PLUS, MINUS, TIMES,
    BEGIN_CALL, END_CALL, RETURN_VALUE, ENTRY, CMP_EQ, CMP_NE, CMP_LT, CMP_GT, CMP_LE,
    CMP_GE, IF_START, IF_ELSE, IF_JOIN, LOOP_BEGIN, LOOP_CHECK, LOOP_END, CELL, READ_CELL, WRITE_CELL,
    EXIT_LOOP, REPEAT_LOOP, STMT_JOIN, RETURN_EARLY, CLOSE_DEAD, DIVIDE, REMAIN, ARRAY, ALIAS, ADDRESS, FOLD_AND, FOLD_OR, FOLD_XOR,
    DATA_START, DATA_BYTE, DATA_END, VIEW_ARG, DATA_ARG, VIEW_LENGTH, VIEW_READ, SHIFT_SIGNED, REGION_ABI, REGION_SLOT, REGION_BEGIN, REGION_END,
    EXPORT_START, EXPORT_TYPE, EXPORT_ARG, EXPORT_CHECK, EXPORT_CALL, EXPORT_END
};

static void emit(Program *p,enum EmitEvent op,int64_t a,int64_t b,int64_t c) {
    if(seed_emit_llvm(op,a,b,c)!=0) fail_at(p,p->tok,-56);
}

// Only checked top-level functions cross this boundary. Names come from
// actual declaration tokens, never comments, import paths or source order.
static void export_function(Program *p,int id) {
    const Function *f=&p->fn[id];
    Token name=f->name;
    emit(p,EXPORT_START,0,0,0);
    if(emit_identifier(p->src.bytes+name.start,name.end-name.start)) fail_at(p,name,-56);
    for(int j=0;j<f->arity;j++) emit(p,EXPORT_TYPE,f->types[j],0,0);
    emit(p,EXPORT_TYPE,f->returns,1,0);
    for(int j=0;j<f->arity;j++) emit(p,EXPORT_ARG,j,f->types[j],0);
    emit(p,EXPORT_CHECK,0,0,0);
    for(int j=0;j<f->arity;j++) {
        if(f->types[j]!=I64) emit(p,EXPORT_CHECK,j,f->types[j],0);
    }
    emit(p,EXPORT_CALL,id,0,0);
    for(int j=0;j<f->arity;j++) emit(p,f->types[j]==BYTES?VIEW_ARG:ARGUMENT,j,j,0);
    emit(p,EXPORT_END,0,0,0);
}

// Each function owns one contiguous postorder slice, ending at its
// result. Parameters use v0..v7. Local names alias their initializer's
// existing SSA value, so referencing one twice never repeats a call.
static void lower_module(Program *p) {
    static int ref[NODES];
    int cursor=0;
    emit(p,PRELUDE,0,0,0);
    if(p->regions) emit(p,REGION_ABI,REGION_CAP,0,0);
    for(int i=0;i<p->used;i++) {
        const Expr *e=&p->nodes[i];
        if(e->op!=BYTE_LITERAL) continue;
        emit(p,DATA_START,i,e->argc,0);
        for(int j=0;j<e->argc;j++) emit(p,DATA_BYTE,p->data[e->slot+j],j,0);
        emit(p,DATA_END,0,0,0);
    }
    for(int id=0;id<p->nf;id++) {
        const Function *f=&p->fn[id];
        emit(p,BEGIN_FN,id,0,0);
        for(int j=0;j<f->arity;j++) emit(p,f->types[j]==BYTES?VIEW_ARG:ARGUMENT,j,j,0);
        emit(p,BODY,seed_call_limit(),0,0);
        for(int j=f->arity;j<f->count;j++) {
            if(f->types[j]>=REGION) emit(p,REGION_SLOT,j,f->types[j]<=BUFFER?REGION_CAP:0,0);
            else if(f->length[j]) emit(p,ARRAY,j,f->length[j],0);
            else if(f->offset[j]) emit(p,ALIAS,j,j-f->offset[j],f->offset[j]);
            else if(f->mode[j]==2) emit(p,CELL,j,0,0);
        }
        for(;cursor<=f->result;cursor++) {
            const Expr *e=&p->nodes[cursor];
            int dst=ref[cursor]=ARGS+cursor;
            switch(e->op) {
            case REGION_OP:
                emit(p,REGION_BEGIN,dst,e->slot,e->value);
                emit(p,REGION_END,e->left<0?-1:ref[e->left],e->right<0?-1:ref[e->right],
                     e->value==SLICE?e->args[0]:-1);
                break;
            case BYTE_LITERAL: case BYTE_REF: break;
            case BYTE_LENGTH: emit(p,VIEW_LENGTH,dst,e->slot,0); break;
            case BYTE_READ: emit(p,VIEW_READ,dst,e->slot,ref[e->left]); break;
            case LITERAL: emit(p,CONSTANT,dst,e->value,0); break;
            case NAME:
                if(f->mode[e->slot]==2) emit(p,READ_CELL,dst,e->slot,0);
                else ref[cursor]=e->slot<f->arity ? e->slot : ref[f->init[e->slot]];
                break;
            case INIT: case WRITE:
                if(f->mode[e->slot]==2 || f->length[e->slot] || f->offset[e->slot])
                    emit(p,WRITE_CELL,e->slot,ref[e->left],0);
                break;
            case ELEMENT: case PUT: {
                int ptr=SLOTS+dst;
                emit(p,ADDRESS,ptr,e->slot,ref[e->left]);
                if(e->op==ELEMENT) emit(p,READ_CELL,dst,ptr,0);
                else emit(p,WRITE_CELL,ptr,ref[e->right],0);
                break;
            }
            case REDUCE: {
                int base=ARGS+NODES+cursor*2*SLOTS;
                emit(p,READ_CELL,base,e->slot,0);
                for(int i=1;i<e->argc;i++) {
                    int next=base+2*i;
                    emit(p,READ_CELL,next-1,e->slot+i,0);
                    emit(p,e->value==AND_K?FOLD_AND:e->value==OR_K?FOLD_OR:FOLD_XOR,
                         next,next-2,next-1);
                }
                ref[cursor]=base+2*(e->argc-1);
                break;
            }
            case LOOP_HEAD: emit(p,LOOP_BEGIN,dst,0,0); break;
            case LOOP_TEST: emit(p,LOOP_CHECK,ARGS+e->slot,ref[e->left],seed_loop_limit()); break;
            case LOOP_RESULT: emit(p,LOOP_END,ARGS+e->slot,0,0); break;
            case EARLY: emit(p,RETURN_EARLY,ref[e->left],dst,0); break;
            case DEAD_END: break;
            case STOP: case AGAIN:
                emit(p,e->op==STOP?EXIT_LOOP:REPEAT_LOOP,ARGS+e->slot,dst,0);
                break;
            case STMT_IF: emit(p,IF_START,dst,ref[e->left],e->at.kind!=IF_K); break;
            case STMT_ELSE: emit(p,IF_ELSE,ARGS+e->slot,0,0); break;
            case END_IF: emit(p,STMT_JOIN,ARGS+e->slot,0,0); break;
            case POSITIVE: ref[cursor]=ref[e->left]; break;
            case COMPARE: {
                int k=e->at.kind;
                emit(p,k==EQ_K?CMP_EQ:k==NE_K?CMP_NE:k=='<'?CMP_LT:k=='>'?CMP_GT:
                     k==LE_K?CMP_LE:CMP_GE,dst,ref[e->left],ref[e->right]);
                break;
            }
            case BRANCH: emit(p,IF_START,ARGS+e->slot,ref[e->left],e->at.kind!=IF_K); break;
            case ALTERNATE: emit(p,IF_ELSE,ARGS+e->slot,0,0); break;
            case CHOOSE: emit(p,IF_JOIN,dst,ref[e->left],ref[e->right]); break;
            case NEGATE: emit(p,MINUS,dst,-1,ref[e->left]); break;
            case EXCLUSIVE_OR: emit(p,FOLD_XOR,dst,ref[e->left],ref[e->right]); break;
            case ASHR: emit(p,SHIFT_SIGNED,dst,ref[e->left],ref[e->right]); break;
            case QUOTIENT: case REMAINDER:
                emit(p,e->op==QUOTIENT?DIVIDE:REMAIN,dst,ref[e->left],ref[e->right]);
                break;
            case ADD: case SUB: case MUL:
                emit(p,e->op==ADD?PLUS:e->op==SUB?MINUS:TIMES,
                     dst,ref[e->left],ref[e->right]);
                break;
            case CALL:
                emit(p,BEGIN_CALL,dst,e->slot,0);
                for(int j=0;j<e->argc;j++) {
                    const Expr *arg=&p->nodes[e->args[j]];
                    if(arg->op==BYTE_LITERAL) emit(p,DATA_ARG,e->args[j],arg->argc,0);
                    else if(arg->op==BYTE_REF) emit(p,VIEW_ARG,arg->slot,0,0);
                    else emit(p,ARGUMENT,ref[e->args[j]],j,0);
                }
                emit(p,END_CALL,0,0,0);
                break;
            }
        }
        emit(p,p->nodes[f->result].op==DEAD_END?CLOSE_DEAD:RETURN_VALUE,ref[f->result],0,0);
    }
    if(p->entry>=0) emit(p,ENTRY,p->entry,0,0);
    else for(int id=0;id<p->nf;id++) {
        if(!p->fn[id].module && p->fn[id].exported) export_function(p,id);
    }
    if(publish_module()!=0) fail_at(p,p->tok,-56);
}

static int program(Source src,Output mode,int hosted,int provider) {
    static Program arena;
    Program *p=&arena;
    static unsigned char combined[LIMIT];
    memcpy(combined,src.bytes,src.length);
    p->src=(Source){combined,src.length};
    p->entry=-1; p->fuel=WORK; p->hosted=hosted; p->provider=provider;
    if(setjmp(p->escape)) return EXIT_FAILURE;
    advance(p);
    while(word(p,p->tok,"import")) import_unit(p);
    while(p->tok.kind!=3) {
        Token first=p->tok;
        if(!word(p,first,"define")) { declaration(p); continue; }
        advance(p);
        if(p->tok.kind==128 || word(p,p->tok,"module")) module_declaration(p);
        else if(p->nf) fail_at(p,first,-40);
        else shape_declaration(p);
    }
    if(mode==LIBRARY) {
        if(p->entry>=0) fail_at(p,p->fn[p->entry].name,-40);
        int exported=0;
        for(int i=0;i<p->nf;i++) exported|=!p->fn[i].module && p->fn[i].exported;
        if(!exported) fail_at(p,p->tok,-40);
    } else if(p->entry<0) fail_at(p,p->tok,-40);
    for(int i=1;i<REGION_MODULE;i++) if(p->aliases[i].kind) {
        p->module=i;
        p->cursor=p->src.length;
        if(core_sizes[i]>LIMIT-p->cursor) fail_at(p,p->aliases[i],-50);
        memcpy(combined+p->cursor,core_units[i],core_sizes[i]);
        p->src.length+=core_sizes[i];
        advance(p);
        while(p->tok.kind!=3) declaration(p);
    }
    resolve_calls(p);
    check_types(p);
    // Compile-only modes retain static checks on every body. A guest trap
    // belongs to execution, including when the entry function is recursive.
    if(mode==LIBRARY || mode==COMPILE) {
        lower_module(p);
        return fflush(stdout)==0 ? EXIT_SUCCESS : EXIT_FAILURE;
    }
    if(mode==TRACE) p->trace=trace_start(p);
    int64_t value=invoke(p,p->entry,NULL);
    if(mode==TRACE) return trace_write(p,p->trace);
    if(mode==SLEB) {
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
