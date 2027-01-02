import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function checkScalarIR(run,clang,work,unit,signedLeb) {
    const verifier=join(work,'verify_scalar'), log=join(work,'ir'), result=join(work,'value');
    const build=spawnSync(clang||process.env.CC||'cc',['-std=c11','-Wall','-Wextra','-Werror',
        '-pedantic','-fsanitize=undefined','-fno-sanitize-recover=all','tools/verify_scalar.c','-o',verifier]);
    assert.equal(build.status,0,build.stderr.toString());
    let passed=0,rejected=0;
    function replay(ir,bytes,expected) {
        writeFileSync(log,ir);
        writeFileSync(result,bytes);
        const p=spawnSync(verifier,[log,result],{timeout:5000});
        assert.equal(p.status,expected,String(ir).slice(0,150)+' '+p.stderr);
        assert.equal(p.stderr.length,0);
        if(expected) rejected++; else passed++;
    }
    const min=-(1n<<63n), max=-min-1n;
    const cases=[
        ['-9223372036854775808 ^^ -1',max],['12 ^^ 10',6n],
        ['if true ^^ false then 42 else 7 fi',42n],
        ['if not false and true xor false or false then 42 else 7 fi',42n],
        ['40+2',42n],['2+3*4',14n],['(2+3)*4',20n],
        ['-9223372036854775808',min],['9223372036854775807-1',max-1n],
        ['(-4611686018427387904)*2',min],['-9223372036854775808 ashr 63',-1n],
        ['Integer.rem(-9223372036854775808,-1)',0n],['Integer.rem(-7,3)',-1n],
        ['-7/3',-2n],['-(+9)',-9n],['-65',-65n],['64',64n],['0',0n],
        ['if true eq false then 1/0 else 7 fi',7n],
        ['ifnot 1>2 then 42 else 8 fi',42n],
        ['if 1<=2 && 2>=2 && 3 neq 4 then 42 else 0 fi',42n],
        ['if false && 1/0 eq 2 then 1 else 9 fi',9n],
        ['if 2*3 < 7 then 40+2 else 1/0 fi',42n]
    ];
    let last;
    for(const [expr,value] of cases) {
        const a=run('--scalar-ir',unit(expr)), b=run('--sleb',unit(expr));
        assert.equal(a.status,0,expr+' '+a.stderr);
        assert.equal(b.status,0,expr+' '+b.stderr);
        assert.deepEqual(b.stdout,signedLeb(value));
        replay(a.stdout,b.stdout,0);
        last=a.stdout.toString();
    }
    const expected='atto.scalar.v1\ni64 const 2\ni64 const 3\ni64 mul 6\ni64 const 7\nbool lt 1\n'+
        'i64 const 40\ni64 const 2\ni64 add 42\ni64 guard1 42\nreturn i64\n';
    assert.equal(last,expected);
    const packet=body=>'atto.scalar.v1\n'+body+'\nreturn i64\n';
    for(const bad of [
        last.replace('mul 6','mul 5'),last.replace('bool lt','i64 lt'),
        last.replace('guard1','guard0'),last.replace('guard1','unknown'),
        last.replace('scalar.v1','scalar.v2'),last.slice(0,-1),last+'\n',last+'\0',
        packet('i64 const 41\ni64 const 1\ni64 xor 42'),
        packet('bool const 1\ni64 const 43\ni64 xor 42'),
        packet('i64 const 1\ni64 const 0\nbool xor 1\ni64 const 42\ni64 guard1 42'),
        packet('bool const 1\nbool const 1\nbool xor 1\ni64 const 42\ni64 guard1 42'),
        packet('i64 add 42'),packet('i64 const 1\ni64 const 42'),
        packet('i64 const +42'),packet('i64 const 042'),packet('i64 const 42 '),
        packet('i64 const 42\0ignored'),packet('i64 const '+'9'.repeat(100)),
        packet('bool const 42'),packet('i64 const 42\ni64 pos 42\ni64 neg 42'),
        packet('i64 const 42\ni64 const 64\ni64 ashr 42'),
        packet('i64 const 42'+'\ni64 pos 42'.repeat(8192))
    ]) replay(bad,Buffer.of(42),1);
    // A wrapping verifier would return exactly the artifact supplied here.
    for(const [a,b,op,wrapped] of [[max,1n,'add',min],[min,1n,'sub',max],
        [min,-1n,'mul',min],[min,-1n,'div',min],[42n,0n,'rem',0n]]) {
        replay(packet('i64 const '+a+'\ni64 const '+b+'\ni64 '+op+' '+wrapped),signedLeb(wrapped),1);
    }
    for(const bad of [[],[43],[42,0],[170,0]]) replay(last,Buffer.from(bad),1);
    for(const input of [unit('other()')+'fnc other():int {return 42;}',
        'pub fnc main(): int { let x=42; return x; }',unit('1/0'),unit('9223372036854775807+1')]) {
        const p=run('--scalar-ir',input);
        assert.equal(p.status,1);
        assert.equal(p.stdout.length,0);
    }
    console.log('Scalar IR replay',{passed,rejected});
}
