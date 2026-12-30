// Build-time only. No guest path is used for module lookup.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const lock=JSON.parse(readFileSync('vendor/atto-stdlib/lock.json','utf8'));
const names=['identity','byte_bounds','size_math'];
const units=names.map(name=>{
    const path='stdlib/core/'+name+'.atto';
    const pin=lock.units.find(u=>u.output===path && u.source===path);
    const data=readFileSync(path);
    if(name==='size_math') {
        // Same Git blob pinned by freestanding-core-source-contract.test.mjs.
        const id=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
        assert.equal(id,'ae7bc1a9200e02635b0ab9d26438f10385564067');
    } else {
        assert.equal(createHash('sha256').update(data).digest('hex'),pin.output_sha256,path);
        assert.equal(pin.source_sha256,pin.output_sha256);
    }
    return data;
});
for(const [i,data] of units.entries())
    console.log('static const unsigned char core'+i+'[]={'+data.join(',')+'};');
console.log('static const unsigned char *const core_units[]={NULL,core0,core1,core2};');
console.log('static const size_t core_sizes[]={0,'+units.map(u=>u.length).join(',')+'};');
console.log('static const char *const core_names[]={NULL,'+names.map(n=>JSON.stringify('core/'+n)).join(',')+'};');
