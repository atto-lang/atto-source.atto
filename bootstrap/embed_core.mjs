// Build-time only. No guest path is used for module lookup.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const lock=JSON.parse(readFileSync('vendor/atto-stdlib/lock.json','utf8'));
const names=['core/identity','core/byte_bounds','core/size_math','alloc/arena_lifecycle','std/stream_watermarks'];
const units=names.map(name=>{
    const path='stdlib/'+name.replace('alloc/','alloc/policy/')+'.atto';
    const source=name==='std/stream_watermarks'?'stdlib/core/stream_watermarks.atto':path;
    const pin=lock.units.find(u=>u.output===path && u.source===source);
    assert.ok(pin,path);
    const data=readFileSync(path);
    assert.equal(createHash('sha256').update(data).digest('hex'),pin.output_sha256,path);
    assert.equal(pin.source_sha256,pin.output_sha256);
    assert.deepEqual(readFileSync('vendor/atto-stdlib/upstream/'+source),data);
    return data;
});
for(const [i,data] of units.entries())
    console.log('static const unsigned char core'+i+'[]={'+data.join(',')+'};');
console.log('static const unsigned char *const core_units[]={NULL,core0,core1,core2,core3,core4};');
console.log('static const size_t core_sizes[]={0,'+units.map(u=>u.length).join(',')+'};');
console.log('static const char *const core_names[]={NULL,'+names.map(n=>JSON.stringify(n)).join(',')+'};');
