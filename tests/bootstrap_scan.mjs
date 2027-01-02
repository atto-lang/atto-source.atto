// Compile the scanner as a library. Its source input arrives at run time,
// so the compiler cannot precompute this token stream.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';

const packed=(a,b,k)=>(a*65537+b)*256+k;
const words='pub fnc main int return const let val mut as set bool true false if then else fi ifnot eq neq <= >= unless while break continue do && || ^^'.split(' ');
const kinds=new Map(words.map((w,i)=>[w,128+i]));
kinds.set('==',147);
kinds.set('!=',148);
kinds.set('ashr',159);

// Independent reference for legal ASCII input in the bootstrap profile.
function expected(source) {
    const re=/[ \t\r\n]+|\/\/[^\n]*|[A-Za-z_]\w*|[0-9]+|&&|\|\||\^\^|[<>=!]=|[!()*,+./:;<=>@[\]{}-]/y;
    const result=[];
    let i=0;
    while(i<source.length) {
        const token=re.exec(source)?.[0];
        assert(token,'Unsupported test input at '+i);
        if(!/^[ \t\r\n]/.test(token) && !token.startsWith('//')) {
            const kind=kinds.get(token) ?? (/^[A-Za-z_]/.test(token)?1:/^[0-9]/.test(token)?2:token.charCodeAt(0));
            result.push(packed(i,re.lastIndex,kind));
        }
        i=re.lastIndex;
    }
    return [...result,packed(i,i,3)];
}

const caller=`#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
extern int64_t atto_scan_next__si_i(const unsigned char *,int64_t,int64_t);
int main(int argc,char **argv) {
    unsigned char data[65537];
    int64_t n=fread(data,1,sizeof data,stdin);
    if(ferror(stdin)) return 1;
    int64_t cursor=argc==2?strtoll(argv[1],NULL,10):0;
    for (;;) {
        int64_t token=atto_scan_next__si_i(data,n,cursor);
        printf("%" PRId64 "\\n",token);
        if(token<0 || token%256==3) return 0;
        int64_t stop=token/256%65537;
        if(stop<=cursor || stop>n) return 2;
        cursor=stop;
    }
}`;

export function checkScan(driver,clang,dir) {
    const read=name=>readFileSync('src/bootstrap_'+name+'.atto','utf8');
    const sources=['lexer','unit','program','scan'].map(read);
    const scanner=sources.join('\n');
    const run=(cmd,args,input)=>{
        const r=spawnSync(cmd,args,{input,timeout:15000,maxBuffer:2097152});
        assert.equal(r.status,0,String(r.error||r.signal||r.stderr));
        return r.stdout;
    };
    const ir=run(resolve(driver),['--library','--profile=core'],scanner);
    assert.match(ir.toString(),/^define i64 @atto_scan_next__si_i\(/m);
    const probes=[
        [' // test\r\nif',0,packed(10,12,142)],['abc-1',3,packed(3,4,45)],
        ['x9//',0,packed(0,2,1)],['x9//',2,packed(4,4,3)],['&&',0,packed(0,2,156)],
        ['a^^b',1,packed(1,3,158)],['^',0,-packed(0,1,1)],['12a',0,-packed(2,3,4)],[' & ',0,-packed(1,2,40)],['|',0,-packed(0,1,40)],
        [Buffer.from([255]),0,-packed(0,1,1)],['a\0',0,-packed(1,2,1)],
        ['a',-1,-2],['a',2,-2],['',0,packed(0,0,3)]
    ];
    // Byte offsets count original source bytes even in Unicode comments.
    const main='pub fnc main():int {return 1;}';
    // Each vector pairs an ill-formed encoding with its first bad offset.
    for(const [sequence,offset] of [
        [[0],0],[[0x80],0],[[0xc0,0x80],0],[[0xe0,0x9f,0x80],1],
        [[0xed,0xa0,0x80],1],[[0xf0,0x8f,0xbf,0xbf],1],[[0xf4,0x90,0x80,0x80],1],
        [[0xf5],0],[[0xff],0],[[0xc2],1],[[0xe2,0x82],2],[[0xf0,0x90,0x80],3]
    ]) {
        const invalid=Buffer.from(sequence);
        probes.push([Buffer.concat([Buffer.from('//'),invalid]),0,
            -packed(2+offset,2+Math.min(offset+1,invalid.length),1)]);
        for(const [prefix,tail] of [['//','\n'+main],[main+'//','']]) {
            const input=Buffer.concat([Buffer.from(prefix),invalid,Buffer.from(tail)]);
            const p=spawnSync(resolve(driver),['--compile'],{input,timeout:5000});
            assert.equal(p.status,1,sequence.join(','));
            assert.equal(p.stdout.length,0);
            const start=prefix.length+offset;
            assert.deepEqual(JSON.parse(p.stderr),{code:-1,start,end:Math.min(start+1,input.length)});
        }
    }
    for(const text of ['café ✓ 🌎','\u0080\u07ff\u0800\ud7ff\ue000\uffff\u{10000}\u{10ffff}',
        'a'.repeat(1021)+'🌎']) {
        const comment='//'+text+'\n';
        const start=Buffer.byteLength(comment);
        run(resolve(driver),['--compile'],comment+main);
        probes.push([comment+'if',0,packed(start,start+2,142)]);
    }
    // Long comments exercise the native loop across windows below. Keep
    // the closed evaluator within its independent instruction budget.
    for(const [bytes,offset,want] of probes) {
        if(Buffer.byteLength(bytes)>1024) continue;
        const call='scan_next(['+[...Buffer.from(bytes)]+'],'+offset+')';
        const guest=scanner+'\npub fnc main(): int {return if '+call+' eq '+want+' then 1 else 0 fi;}';
        assert.deepEqual(run(resolve(driver),['--sleb','--profile=core'],guest),Buffer.from([1]),call);
    }
    if(!clang) return;
    const ll=join(dir,'scan.ll'), c=join(dir,'scan.c'), exe=join(dir,'scan');
    writeFileSync(ll,ir);
    writeFileSync(c,caller);
    const inputs=[...sources,read('precedence'),words.join(' ')+' ashr == !=',
        sources[0].replace('pub fnc seed_byte_kind','fnc changed_byte_kind'),
        'a_1/2// replay\n @a.b[0] !x <= >= <- ->', ' '.repeat(1023)+'//word\nlet',
        ' '.repeat(65534)+'&&', '1'.repeat(65536), 'x'.repeat(65536), '//'.repeat(32768)];
    const corpus=inputs.map(input=>[input,expected(input)]);
    for(const level of ['-O0','-O2']) {
        run(clang,[level,ll,c,'-o',exe]);
        for(const [input,tokens] of corpus) {
            assert.equal(run(exe,[],input).toString(),tokens.join('\n')+'\n');
        }
        for(const [input,offset,want] of [...probes,['x'.repeat(65537),0,-packed(65536,65536,21)]]) {
            assert.equal(run(exe,[String(offset)],input).toString().trim().split('\n')[0],String(want));
        }
    }
    console.log('Compiled Atto scanner verified at -O0 and -O2, including lexer source',
        corpus[0][1].length-1,'lexer tokens and EOF');
}
