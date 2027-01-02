// Link the unedited library IR directly to an independent native client.
// No declaration order, internal function numbers or synthetic main required.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';

const main='pub fnc main():int {return 42;}';
const trap='pub fnc main():int {return 1/0;}';
const hidden='fnc secret(int n):int {return n+7;}';
const nested='define module inner {pub fnc member():int {return 3;}}';
const first='pub fnc left(int n):int {return secret(n);}';
const second='pub fnc right(n:int):int {return n-inner.member();}';
const imported='import module id from core.identity;';
const common=`
// pub fnc decoy(int n):int {return 0;}
pub fnc bits(int a,int b):int {return a ^^ b;}
pub fnc strict(bool a,int n):bool {return a ^^ (1/n eq 1);}
pub fnc zero():int {return id.identity(0);}
pub fnc invert(bool b):bool {return !b;}
pub fnc pick(Array<byte> x, bool enabled, int i):int {
    return if enabled then x[i] else x.length fi;
}
`;
const api=['atto_bits__ii_i','atto_invert__b_b','atto_left__i_i','atto_pick__sbi_i','atto_right__i_i','atto_strict__bi_b','atto_zero___i'];
const caller=`#include <stdint.h>
#include <stddef.h>
extern int64_t atto_bits__ii_i(int64_t,int64_t);
extern int64_t atto_strict__bi_b(int64_t,int64_t);
extern int64_t atto_left__i_i(int64_t);
extern int64_t atto_right__i_i(int64_t);
extern int64_t atto_zero___i(void);
extern int64_t atto_invert__b_b(int64_t);
extern int64_t atto_pick__sbi_i(const uint8_t *, int64_t, int64_t, int64_t);
extern int64_t atto_seed_byte_kind__i_i(int64_t);
extern int64_t atto_seed_lex_step__iiii_i(int64_t,int64_t,int64_t,int64_t);
int main(int argc,char **argv) {
    const uint8_t bytes[]={0,128,255};
    if (argc>1) {
        switch (argv[1][0]) {
            case 'x': atto_strict__bi_b(0,0); break;
            case 'y': atto_strict__bi_b(1,0); break;
            case 'b': atto_invert__b_b(2); break;
            case 'l': atto_pick__sbi_i(bytes,-1,0,0); break;
            case 'p': atto_pick__sbi_i(NULL,1,0,0); break;
            case 'i': atto_pick__sbi_i(bytes,3,1,3); break;
        }
        return 1; // Every invalid probe must trap.
    }
    const int64_t edges[]={INT64_MIN,INT64_MAX,-1,0,1,42,INT64_C(1)<<47};
    for(int i=0;i<7;i++) for(int j=0;j<7;j++)
        if(atto_bits__ii_i(edges[i],edges[j])!=(edges[i]^edges[j])) return 8;
    for(int a=0;a<2;a++) for(int n=1;n<=2;n++)
        if(atto_strict__bi_b(a,n)!=(a^(n==1))) return 9;
    const int64_t x=INT64_C(1)<<52;
    if (atto_left__i_i(x)!=x+7 || atto_right__i_i(x)!=x-3 || atto_zero___i()!=0) return 2;
    if (atto_invert__b_b(0)!=1 || atto_invert__b_b(1)!=0) return 3;
    if (atto_pick__sbi_i(NULL,0,0,0)!=0 || atto_pick__sbi_i(bytes,3,0,9)!=3) return 4;
    for (int i=0;i<3;i++) if (atto_pick__sbi_i(bytes,3,1,i)!=bytes[i]) return 5;
    if (atto_seed_byte_kind__i_i('a')!=1 || atto_seed_byte_kind__i_i('7')!=2) return 6;
    if (atto_seed_lex_step__iiii_i(0,0,0,'a')!=1 ||
        atto_seed_lex_step__iiii_i(0,1,1,'7')!=1 ||
        atto_seed_lex_step__iiii_i(0,2,1,'+')!=2*256+1 ||
        atto_seed_lex_step__iiii_i(2,2,0,'+')!=3*256+'+' ||
        atto_seed_lex_step__iiii_i(3,3,0,-1)!=3) return 7;
    return 0;
}`;

export function checkLibrary(driver,clang,dir) {
    const run=(mode,input,flags=[])=>spawnSync(resolve(driver),[mode,...flags],{input,encoding:'utf8',timeout:5000});
    const emit=(mode,input,flags)=>{
        const r=run(mode,input,flags);
        assert.equal(r.status,0,r.stderr);
        assert.equal(r.stderr,'');
        return r.stdout;
    };
    const denied=[
        ...['actor','module','loop','return','define'].map(word=>
            ['--library','pub fnc '+word+'():int {return 42;}',-40]),
        ['--library','pub fnc f(int actor):int {return actor;}',-40],
        ['--library','pub fnc f():int {val done=1; return done;}',-40],
        ['--library','import module module from core.identity;'+hidden+first,-40],
        ['--library','define struct S as int actor; end '+first+hidden,-40],
        ['--program',trap,-60],['--sleb',trap,-60],['--compile',hidden,-40],
        ['--library',''],['--library',hidden],['--library',nested],['--library',imported+hidden],
        ['--library',first+hidden+main],['--library','pub fnc bad():int {return 9223372036854775808;}',-52],
        ['--library',hidden+first+first,-51],['--library',first,-53],
        ['--library',first+hidden+'fnc unused():bool {return 0;}',-58],
        ['--compile',main+'fnc unused():int {return if true then 1 else false fi;}',-58],
        ['--library',first+hidden,-62,['--compile']],['--compile',main,-62,['--library']],
        ['--library','import module a from alloc.byte_region;'+first+hidden,-63,['--profile=core']],
        ['--compile','import module b from std.buffer;'+main,-64,['--profile=core']]
    ];
    for (const [mode,input,code,flags] of denied) {
        const r=run(mode,input,flags);
        assert.equal(r.status,1,input);
        assert.equal(r.stdout,'',input);
        const d=JSON.parse(r.stderr);
        assert(d.code<0 && d.start>=0 && d.start<=d.end && d.end<=input.length,input);
        if (code!==undefined) assert.equal(d.code,code,input);
    }
    emit('--library','pub fnc do(int shared):int {return shared;}'+
        'pub fnc done():int {val untrusted=3; return do(untrusted);}');
    assert.equal(emit('--compile',main),emit('--program',main));
    const deferred=emit('--compile',trap);
    assert.match(deferred,/define i32 @main\(\)/);
    const lexer=emit('--library',readFileSync('src/bootstrap_lexer.atto'),['--profile=core']);
    assert.doesNotMatch(lexer,/@atto_seed_lex_validated/);
    const libraries=[first+second+hidden+nested,nested+hidden+second+first].map(src=>{
        const ir=emit('--library',imported+src+common,['--profile=core']);
        const names=[...ir.matchAll(/^define (?!internal |private )[^@\n]*@([^ (]+)\(/gm)].map(m=>m[1]);
        assert.deepEqual(names.sort(),api);
        return ir;
    });
    console.log('Compile-only and library checks passed, denials',denied.length);
    if (!clang) return;
    const file=name=>join(dir,'library-'+name);
    const link=(...args)=>{
        const r=spawnSync(clang,[...args,'-o',file('probe')],{encoding:'utf8',timeout:15000});
        assert.equal(r.status,0,r.stderr);
    };
    const execute=(args=[])=>spawnSync(file('probe'),args,{timeout:5000,cwd:dir});
    writeFileSync(file('deferred.ll'),deferred);
    link(file('deferred.ll'));
    assert.equal(execute().signal,'SIGILL');
    writeFileSync(file('lexer.ll'),lexer);
    writeFileSync(file('client.c'),caller);
    for (const ir of libraries) {
        writeFileSync(file('api.ll'),ir);
        for (const level of ['-O0','-O2']) {
            link(level,file('client.c'),file('api.ll'),file('lexer.ll'));
            assert.equal(execute().status,0);
            for (const probe of ['bool','length','pointer','index','x','y']) assert.equal(execute([probe]).signal,'SIGILL',probe);
        }
    }
    console.log('Native typed exports, reordered declarations, lexer, and runtime traps passed');
}
