// Only the flat scalar bootstrap unit uses this adapter. The driver emits
// internal functions in declaration order with a leading call-depth argument.
// Check both sides of the ABI before adding any public wrappers.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = file => readFileSync(file,'utf8');
const source = read(process.argv[2]);
const ir = read(process.argv[3]);
const api = new Map();
for (const file of ['bootstrap/program.h','bootstrap/source_driver.c']) {
    for (const [,name,args] of read(file).matchAll(/^extern int64_t (seed_\w+)\(([^)]*)\);$/gm)) {
        if (name==='seed_emit_llvm') continue;
        assert.match(args,/^(?:void|int64_t(?:,int64_t)*)$/);
        assert(!api.has(name));
        api.set(name,args==='void'?0:args.split(',').length);
    }
}
assert(api.size>0);
const declarations = [...source.matchAll(/^(pub )?fnc (\w+)\(([^)]*)\): int \{/gm)];
const definitions = [...ir.matchAll(/^define internal i64 @f(\d+)\(([^)]*)\) \{/gm)];
assert.equal(declarations.length,definitions.length);
const wrappers=[];
for(const [id,[,visible,name,params]] of declarations.entries()) {
    const args = params ? params.split(',').map((param,i)=>{
        assert.match(param.trim(),/^int \w+$/);
        return 'i64 %v'+i;
    }) : [];
    const tail=args.map(arg=>', '+arg).join('');
    assert.equal(definitions[id][1],String(id));
    assert.equal(definitions[id][2],'i64 %call_depth'+tail);
    if (!api.has(name)) continue;
    assert(visible);
    assert.equal(args.length,api.get(name),name);
    api.delete(name);
    wrappers.push('define i64 @'+name+'('+args.join(', ')+') {\n'+
        '  %r = call i64 @f'+id+'(i64 0'+tail+')\n  ret i64 %r\n}\n');
}
assert.deepEqual([...api.keys()],[]);
assert.equal(ir.match(/^define i32 @main\(\)/gm)?.length,1);
process.stdout.write(ir.replace('define i32 @main()', 'define internal i32 @seed_test_main()')+'\n'+wrappers.join(''));
