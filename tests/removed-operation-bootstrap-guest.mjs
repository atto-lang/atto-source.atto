#!/usr/bin/env node
// Execute compiled Atto seed, not a host-only reimplementation.
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const [compiler,sourcePath,expectedBlob]=process.argv.slice(2);
assert.match(expectedBlob,/^[0-9a-f]{40}$/);
const bytes=readFileSync(sourcePath);
assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),expectedBlob);
const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
const words=['rt','fail','rt_','fail_','r','f','RT','FAIL','rtfail','x',''];
const pack=s=>{let n=0n;for(const b of Buffer.from(s))n=(n<<8n)|BigInt(b);return n};
const checks=[];
for(const left of words)for(const right of words){
 const l=pack(left),r=pack(right);
 checks.push([left.length,l,right.length,r,left==='rt'&&right==='fail'?-1:0]);
}
for(const [a,b,c,d] of [[-1,29300,4,1717660012],[2,29300,5,1717660012],[2,-1,4,1717660012],[2,29300,4,-1],[2,9223372036854775807n,4,1717660012],[2,29300,4,9223372036854775807n],[0,29300,4,1717660012],[2,29300,0,1717660012]]){
 checks.push([a,b,c,d,0]);
}
const root=mkdtempSync(join(tmpdir(),'atto-removed-pair-'));
try{
 let executed=0;
 for(let i=0;i<checks.length;i+=25){
  const chunk=checks.slice(i,i+25);
  const file=join(root,'seed.atto');
  writeFileSync(file,source+'\npub fnc main(): int {\n'+chunk.map(([a,b,c,d,w])=>'if removed_operation_pair('+[a,b,c,d].join(', ')+') neq '+w+' then return 1; fi').join('\n')+'\nreturn 42;\n}\n');
  const run=spawnSync(compiler,[file],{timeout:60000,maxBuffer:4*1024*1024});
  assert.ifError(run.error);assert.equal(run.status,0,run.stderr.toString());
  const module=new WebAssembly.Module(run.stdout);
  assert.deepEqual(WebAssembly.Module.imports(module),[]);
  const instance=new WebAssembly.Instance(module,{});
  assert.equal(instance.exports.main(),42n);
  assert.equal(BigInt(instance.exports.panic_code.value),0n);
  executed+=chunk.length;
 }
 assert.equal(executed,129);
 console.log('ATTO_REMOVED_PAIR_SEED_PASS checks='+executed+' self_hosted=false');
}finally{rmSync(root,{recursive:true,force:true})}
