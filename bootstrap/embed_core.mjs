// Build-time only. No guest path is used for module lookup.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const lock=JSON.parse(readFileSync('vendor/atto-stdlib/lock.json','utf8'));
const names=['core/identity','core/byte_bounds','core/size_math','alloc/arena_lifecycle','std/stream_watermarks','core/math','core/hash','core/cell'];
const wrapped=new Set(['core/math','core/hash','core/cell']);
// These class declarations exceed the scalar parser. Verify the same source
// closure before enabling their bounded bootstrap lowering. No guest paths.
for(const key of ['core/io','core/u32_endian','alloc/byte_region','std/buffer']) {
    const path='stdlib/'+key+'.atto';
    const pin=lock.units.find(u=>u.output===path && u.source===path);
    assert.ok(pin,path);
    const bytes=readFileSync(path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.output_sha256,path);
    assert.equal(pin.source_sha256,pin.output_sha256);
    assert.deepEqual(readFileSync('vendor/atto-stdlib/upstream/'+path),bytes);
}
const units=names.map(name=>{
    const source=name==='std/stream_watermarks'?'stdlib/core/stream_watermarks.atto':'stdlib/'+name.replace('alloc/','alloc/policy/')+'.atto';
    const path=wrapped.has(name)?'library/atto.core/'+name.split('/')[1]+'.atto':('stdlib/'+name.replace('alloc/','alloc/policy/')+'.atto');
    const pin=lock.units.find(u=>u.output===path && u.source===source);
    assert.ok(pin,path);
    const data=readFileSync(path);
    assert.equal(createHash('sha256').update(data).digest('hex'),pin.output_sha256,path);
    assert.equal(pin.source_sha256,pin.output_sha256);
    assert.deepEqual(readFileSync('vendor/atto-stdlib/upstream/'+source),data);
    if (!wrapped.has(name)) return data;
    // The import parser supplies the module identity. Verify and remove just
    // the canonical outer module frame; all member bytes stay verbatim.
    const moduleName=name.split('/')[1];
    const header=Buffer.from('define module '+moduleName+' as\n');
    const footer=Buffer.from('\nend\n');
    const start=data.indexOf(header);
    assert.ok(start>=0 && data.subarray(0,start).toString('utf8').split('\n').every(line=>!line.trim()||line.trimStart().startsWith('//')),path);
    assert.ok(data.subarray(-footer.length).equals(footer),path);
    return data.subarray(start+header.length,data.length-footer.length);

});
// The final two IDs are lowered directly, outside the scalar source table.
const region=names.push('alloc/byte_region');
const buffer=names.push('std/buffer');
console.log('enum { REGION_MODULE='+region+', BUFFER_MODULE='+buffer+' };');
for(const [i,data] of units.entries())
    console.log('static const unsigned char core'+i+'[]={'+data.join(',')+'};');
console.log('static const unsigned char *const core_units[]={NULL,'+units.map((_,i)=>'core'+i).join(',')+'};');
console.log('static const size_t core_sizes[]={0,'+units.map(u=>u.length).join(',')+'};');
console.log('static const char *const core_names[]={NULL,'+names.map(n=>JSON.stringify(n)).join(',')+'};');
