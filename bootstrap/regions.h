// Bounded bootstrap projection of alloc.byte_region and std.buffer.
// Only initialized lexical owners and borrowed views can be receivers.
// No operation exposes storage as a scalar or returns it to the caller.
static void region_access(Program *p,Function *f,int slot,Token at,int writing) {
    if(writing && !f->writable[slot]) fail_at(p,at,-57);
    for(int i=0;i<f->count;i++)
        if(!f->hidden[i] && f->owner[i]==slot+1 &&
           (writing || f->types[i]==EXCLUSIVE_VIEW)) fail_at(p,at,-70);
}

static int region_args(Program *p,Function *f,Expr op,int count,int depth) {
    take(p,'(');
    op.left=op.right=-1;
    if(count) op.left=expression(p,f,1,depth+1);
    if(count>1) {
        take(p,',');
        op.right=expression(p,f,1,depth+1);
    }
    take(p,')');
    return node(p,op);
}

// Only recognize allocation and view initializers here. Ordinary scalar
// expressions must remain available to the Pratt parser without side effects.
static int region_binding(Program *p,Function *f,Token name,int mode,int writable) {
    Token receiver=p->tok;
    if(receiver.kind!=1) return 0;
    int parent=lookup(p,f,receiver);
    int module=parent<0?module_alias(p,receiver):0;
    if(module!=REGION_MODULE && module!=BUFFER_MODULE &&
       (parent<0 || f->types[parent]!=BUFFER)) return 0;
    size_t cursor=p->cursor;
    advance(p);
    take(p,'.');
    Token method=take(p,1);
    int slot=f->count, count=1;
    Expr op={.op=REGION_OP,.at=method,.slot=slot,.value=MAKE,.statement=1};
    if(parent>=0) {
        int exclusive=word(p,method,"view_mut");
        if(!exclusive && !word(p,method,"view")) {
            p->cursor=cursor;
            p->tok=receiver;
            return 0;
        }
        region_access(p,f,parent,method,exclusive);
        op.value=SLICE;
        op.slot=parent;
        op.args[0]=slot;
        op.type=exclusive?EXCLUSIVE_VIEW:SHARED_VIEW;
        count=2;
        writable=writable && exclusive;
    } else {
        if(module==BUFFER_MODULE) {
            if(!word(p,method,"ByteBuffer")) fail_at(p,method,-53);
            take(p,'.');
            method=take(p,1);
            if(!word(p,method,"allocate")) fail_at(p,method,-53);
            op.type=BUFFER;
        } else {
            if(word(p,method,"empty")) count=0;
            else if(!word(p,method,"allocate_zeroed")) fail_at(p,method,-53);
            op.type=REGION;
        }
        if(f->has_arena) fail_at(p,method,-50);
        f->has_arena=p->regions=1;
    }
    int init=region_args(p,f,op,count,0);
    take(p,';');
    bind_slot(p,f,name,init,mode);
    f->types[slot]=op.type;
    f->owner[slot]=parent+1;
    f->writable[slot]=writable;
    return 1;
}

static int region_member(Program *p,Function *f,int slot,int depth,int statement) {
    if(p->tok.kind!='.') fail_at(p,p->tok,-58);
    advance(p);
    Token t=take(p,1);
    Type type=f->types[slot];
    int action,count;
    if(word(p,t,"byte_len") || word(p,t,"length")) {action=SIZE; count=0;}
    else if(word(p,t,"byte_at")) {action=PEEK; count=1;}
    else if(word(p,t,"set_byte")) {action=POKE; count=2;}
    else if(type==REGION && word(p,t,"resize")) {action=RESIZE; count=1;}
    else if(word(p,t,type==REGION?"read_byte":"read_u8")) {action=READ_BYTE; count=1;}
    else if(word(p,t,type==REGION?"write_byte":"write_u8")) {action=WRITE_BYTE; count=2;}
    else fail_at(p,t,-53);
    if(!statement && (action==RESIZE || action==WRITE_BYTE)) fail_at(p,t,-58);
    region_access(p,f,slot,t,action==RESIZE || action==POKE || action==WRITE_BYTE);
    Expr op={.op=REGION_OP,.value=action,.slot=slot,.at=t,.statement=statement,
             .type=action==POKE?BOOL:I64};
    return region_args(p,f,op,count,depth);
}

static int64_t region_apply(Program *p,const Expr *e,int64_t x,int64_t y) {
    RegionFrame *frame=p->frame;
    Descriptor *d=&frame->descriptors[e->slot];
    if(e->value==MAKE || e->value==RESIZE) {
        if(x<0 || x>REGION_CAP) fail_at(p,e->at,-69);
        int64_t old=e->value==MAKE ? 0 : d->length;
        if(x>old) memset(frame->bytes+old,0,(size_t)(x-old));
        *d=(Descriptor){x,0};
        return 0;
    }
    if(e->value==SIZE) return d->length;
    if(e->value==SLICE) {
        if(x<0 || x>y || y>d->length) fail_at(p,e->at,-61);
        frame->descriptors[e->args[0]]=(Descriptor){y-x,d->start+x};
        return 0;
    }
    if(x<0 || x>=d->length) {
        if(e->value==PEEK) return -1;
        if(e->value==POKE) return 0;
        fail_at(p,e->at,-61);
    }
    if(e->value==READ_BYTE || e->value==PEEK) return frame->bytes[d->start+x];
    if(y<0 || y>255) {
        if(e->value==POKE) return 0;
        fail_at(p,e->at,-71);
    }
    frame->bytes[d->start+x]=(unsigned char)y;
    return 1;
}
