// Run the same closed programs through the checked evaluator and native linker.
// Probe additional parameters unknown at compile time when Clang is available.
import {strict as assert} from 'node:assert';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

const provider=['--allocator-provider=bounded-arena'];
const hosted=['--profile=std',...provider];
const alloc='import module bytes from "atto.alloc/byte_region";';
const std='import module bytes from std.buffer;';
const main=body=>'pub fnc main():int {'+body+'}';
const region=body=>alloc+main('val r=bytes.allocate_zeroed(9);'+body);
const buffer=body=>std+main('val b=bytes.ByteBuffer.allocate(8);'+body);
const views='const a=b.view(1,4); const c=b.view(3,8);';
const exclusive='val w=b.view_mut(2,5);';
export const regionCases=[
    [alloc+main("const mut r=bytes.allocate_zeroed(1); r.write_byte(0,42); return r.read_byte(0);"),42n,provider],
    [region('r.write_byte(0,42); return r.byte_at(0);'),42n,['--profile=alloc',...provider]],
    [region('r.write_byte(0,42); return r.byte_at(0);'),42n,[...provider,'--profile=alloc']],
    [region('return r.length()+r.byte_len()+r.read_byte(8);'),18n,provider],
    [region('r.write_byte(7,255); r.write_byte(8,128); r.resize(8); r.resize(9); return r.byte_at(7)+r.byte_at(8);'),255n,provider],
    [region('r.write_byte(1,17); r.resize(1); r.resize(7); return r.byte_at(1);'),0n,provider],
    [region('r.write_byte(0,42); if r.set_byte(0,256) || r.set_byte(-1,0) || r.set_byte(9,0) || r.set_byte(0,-1) {return 0;} return r.read_byte(0);'),42n,provider],
    [region('return r.byte_at(9223372036854775807)+r.byte_at(-1);'),-2n,provider],
    [region('if false && r.set_byte(0,255) {return 0;} return r.byte_at(0);'),0n,provider],
    [alloc+main('let mut r=bytes.empty(); r.resize(4096); r.write_byte(4095,241); return r.read_byte(4095);'),241n,provider],
    [alloc+'fnc child():int {val c=bytes.allocate_zeroed(1); c.write_byte(0,10); return c.byte_at(0);}'+main('val p=bytes.allocate_zeroed(1); p.write_byte(0,32); return child()+p.byte_at(0);'),42n,provider],
    [alloc+main('let i=0; while i<12 {val r=bytes.allocate_zeroed(1); if r.byte_at(0) neq 0 {return 0;} r.write_byte(0,7); set i <- i+1;} return 42;'),42n,provider],
    [buffer('b.write_u8(3,21);'+views+'return a.byte_at(2)+c.read_u8(0);'),42n,hosted],
    [buffer('if true {'+exclusive+'w.write_u8(2,42);} return b.read_u8(4);'),42n,hosted],
    [buffer('if true {'+views+'if c.byte_at(5) neq -1 {return 0;}} b.write_u8(0,42); return b.byte_at(0);'),42n,hosted],
    [buffer('const e=b.view(8,8); return e.byte_len()+e.byte_at(0);'),-1n,hosted],
    [buffer(exclusive+'if w.set_byte(3,42) {return 0;} return w.length();'),3n,hosted]
];
const denials=[
    [alloc+main("const mut r=bytes.empty(); set r <- 1; return 0;"),-57],
    [region("set r <- 1; return 0;"),-57],
    [region('return 0;'),-63,['--profile=alloc']],
    [region('return 0;'),-63,['--profile=core',...provider]],
    [buffer('return 0;'),-64,['--profile=alloc',...provider]],
    [region('return 0;'),-62,['--profile=alloc','--profile=std',...provider]],
    [region('return 0;'),-63,[]],[buffer('return 0;'),-64,provider],
    [buffer('return 0;'),-63,['--profile=std']],
    [alloc+main('val r=bytes.allocate_zeroed(-1); return 0;'),-69],
    [region('r.resize(4097); return 1;'),-69],
    [region('r.resize(-1); return 1;'),-69],
    [region('return r.read_byte(-1);'),-61],
    [region('r.write_byte(9,256); return 0;'),-61],
    [region('r.write_byte(0,256); return 0;'),-71],
    [region('r.write_byte(0,-1); return 0;'),-71],
    [region('return r.byte_at(true);'),-58],
    [region('return r;'),-58],
    [region('let x=r; return 0;'),-58],
    [region('val other=bytes.empty(); return 0;'),-50],
    [alloc+main('const r=bytes.allocate_zeroed(2); return if r.set_byte(0,1) then 1 else 0 fi;'),-57],
    [alloc+'fnc unused():int {const r=bytes.empty(); r.resize(1); return 0;}'+main('return 1;'),-57],
    [buffer('const v=b.view(0,9); return 0;'),-61,hosted],
    [buffer('const v=b.view(5,2); return 0;'),-61,hosted],
    [buffer('const v=b.view(-1,1); return 0;'),-61,hosted],
    [buffer(views+'b.write_u8(0,1); return 0;'),-70,hosted],
    [buffer(views+exclusive+'return 0;'),-70,hosted],
    [buffer(exclusive+views+'return 0;'),-70,hosted],
    [buffer(exclusive+'return b.byte_at(1);'),-70,hosted],
    [buffer(exclusive+'val z=b.view_mut(0,1); return 0;'),-70,hosted],
    [buffer('val a=b.view(0,8); a.write_u8(0,1); return 0;'),-57,hosted],
    [buffer(exclusive+'return w;'),-58,hosted],
    [buffer('if true {'+exclusive+'} return w.length();'),-53,hosted],
    [buffer('return b.read_u64_le(0);'),-53,hosted]
];

export function checkRegions(driverRun,clang,work) {
    for(const [input,want,flags=provider] of denials) for(const mode of ['--sleb','--program']) {
        const result=driverRun(mode,input,flags);
        assert.equal(result.status,1,input);
        assert.equal(result.stdout.length,0,input);
        assert.equal(JSON.parse(result.stderr).code,want,input);
    }
    console.log('Byte storage denials',2*denials.length);
    if (!clang) return;
    const code=std+'fnc probe(int end_offset,int offset,int value):int {'+
        'val b=bytes.ByteBuffer.allocate(9); b.write_u8(7,42); '+
        'if true {val w=b.view_mut(2,end_offset); w.set_byte(offset,value);} return b.byte_at(7);}'+
        main('return probe(8,5,42);');
    const compiled=driverRun('--program',code,hosted);
    assert.equal(compiled.status,0,compiled.stderr.toString());
    const ir=compiled.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
        '\ndefine i64 @run(i64 %a,i64 %b,i64 %c) {\n  %r = call i64 @f0(i64 1,i64 %a,i64 %b,i64 %c)\n  ret i64 %r\n}\n';
    const exe=join(work,'region');
    const caller=`#include <stdint.h>
#include <stdlib.h>
extern int64_t run(int64_t,int64_t,int64_t);
int main(int argc,char **argv) {
    if(argc!=4) return 1;
    return (int)run(strtoll(argv[1],0,10),strtoll(argv[2],0,10),strtoll(argv[3],0,10));
}`;
    for (const level of ['-O0','-O2']) {
        const build=spawnSync(clang,[level,'-x','ir','-','-o',exe+'.o','-c'],{input:ir});
        assert.equal(build.status,0,build.stderr.toString());
        const link=spawnSync(clang,[level,exe+'.o','-x','c','-','-o',exe],{input:caller});
        assert.equal(link.status,0,link.stderr.toString());
        for (const [end,offset,value,want] of [[8,5,255,255],[7,5,255,42],[8,5,256,42],
            [8,5,-1,42],[2,0,1,42],[9,-1,1,42],[9,9223372036854775807n,1,42],
            [10,0,0,null],[-1,0,0,null],[9223372036854775807n,0,0,null]]) {
            const result=spawnSync(exe,[end,offset,value].map(String),{timeout:5000});
            if(want===null) assert.equal(result.signal,'SIGILL');
            else assert.equal(result.status,want);
        }
    }
    console.log('Native bounded byte view probes passed at -O0 and -O2');
}
