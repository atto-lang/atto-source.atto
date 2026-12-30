import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,openSync,closeSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';

const [, , driver, clang] = process.argv;
assert(driver);
const dir = mkdtempSync(join(tmpdir(),'atto-source-'));
const wrap = expr => 'pub fnc main(): int { return '+expr+'; }';
function compile(bytes) {
    const file = join(dir,'external.atto');
    writeFileSync(file,bytes);
    const fd = openSync(file,'r');
    try {
        return spawnSync(resolve(driver),[],{stdio:[fd,'pipe','pipe'],encoding:'utf8',timeout:5000});
    } finally {closeSync(fd);}
}
try {
    const positive = [
        [readFileSync('tests/fixtures/return42.atto'),42],
        [wrap('7-2*3'),1],[wrap('0-64'),-64],[wrap('63'),63],
        ['pub\tfnc main( ) : int {\r\n return 0;} ',0],
        [wrap('9').padEnd(65536),9],[wrap('4 * 8 + 11'),43]
    ];
    for (const [bytes,value] of positive) {
        const p=compile(bytes);
        assert.equal(p.status,0,p.stderr);
        assert.equal(p.stderr,'');
        assert.equal(p.stdout,'define i32 @main() {\n  ret i32 '+value+'\n}\n');
        if (clang) {
            const exe=join(dir,'guest'+value);
            const linked=spawnSync(clang,['-x','ir','-','-o',exe],{input:p.stdout,encoding:'utf8',timeout:15000});
            assert.equal(linked.status,0,linked.stderr);
            assert.equal(spawnSync(exe,[],{timeout:5000}).status,value & 255);
        }
    }
    const negative = [
        ['',-40,0,0],['pub',-40,3,3],['pubx',-40,0,4],
        ['pub fnc main2',-40,8,13],['pub fnc main(): bool',-40,16,20],
        [wrap('1 2'),-30],[wrap(''),-24],[wrap('1+'),-24],[wrap('1x'),-4],
        [wrap('10000'),-31],[wrap('9999*2'),-32],[wrap('64'),-6],[wrap('0-65'),-5],
        [wrap('x'),-41],[wrap('1/2'),-1],[wrap('1')+'x',-40],
        [wrap('1')+'\0',-1],[wrap('1').slice(0,-1),-40],
        [wrap('1').padEnd(65537),-21,65536,65537],
        [Buffer.from([255]),-1,0,1],['a'.repeat(65536),-40,0,65536]
    ];
    for (const [bytes,code,start,end] of negative) {
        const p=compile(bytes);
        assert.equal(p.status,1,p.stderr);
        assert.equal(p.stdout,'');
        const d=JSON.parse(p.stderr);
        assert.equal(d.code,code,p.stderr);
        assert(d.start>=0 && d.start<=d.end && d.end<=bytes.length);
        if (start!==undefined) assert.deepEqual(d,{code,start,end});
    }
    console.log({positive:positive.length,negative:negative.length,nativeLink:!!clang});
} finally {rmSync(dir,{recursive:true,force:true});}
