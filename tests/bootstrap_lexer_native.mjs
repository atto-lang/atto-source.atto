// Run from repository root with an independently verified oreslang-llvmc and Clang.
// Each batch embeds the unmodified lexer plus an Atto guest entry point.
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import assert from 'node:assert/strict';

const [compilerPath, clang, expectedHash] = process.argv.slice(2);
assert(compilerPath && clang && /^[a-f0-9]{64}$/.test(expectedHash), 'expected compiler, clang and compiler SHA256');
const compiler = resolve(compilerPath);
const digest = data => createHash('sha256').update(data).digest('hex');
assert.equal(digest(readFileSync(compiler)), expectedHash);
const source = readFileSync('src/bootstrap_lexer.atto','utf8');
const vectors = [];
for (let b = -2; b <= 256; ++b) {
    const ch = String.fromCharCode(b);
    const k = b === -1 ? 3 : /[ \r\n\t]/.test(ch) ? 0 :
        /[a-zA-Z_]/.test(ch) ? 1 : /[0-9]/.test(ch) ? 2 :
        '()*+,-:;={}'.includes(ch) ? b : -1;
    vectors.push([7,7,0,b,k < 4 ? k : 8*256+k],
        [0,7,1,b,k < 0 ? -1 : k === 1 || k === 2 ? 1 : 7*256+1],
        [0,7,2,b,k < 0 ? -1 : k === 1 ? -4 : k === 2 ? 2 : 7*256+2]);
}
vectors.push([0,65536,2,-1,65536*256+2],[65535,65535,0,43,65536*256+43],
    [65536,65536,0,-1,3],[0,65536,1,97,-3],[0,65537,1,-1,-3],
    [-1,0,1,-1,-2],[1,0,1,-1,-2],[0,1,3,-1,-2],[0,1,-1,-1,-2],
    [0,0,1,-1,-2],[0,1,0,-1,-2]);
const cwd = mkdtempSync(join(tmpdir(),'atto-lex-'));
function run(cmd,args) {
    const p = spawnSync(cmd,args,{cwd,encoding:'utf8',timeout:30000,maxBuffer:8388608});
    if (p.error) throw p.error;
    assert.equal(p.signal,null);
    assert.equal(p.status,0,cmd+' exit '+p.status+' '+p.stderr.slice(0,1500));
    return p.stdout;
}
try {
    for (let i=0;i<vectors.length;i+=40) {
        const cases = vectors.slice(i,i+40);
        const checks = cases.map(([a,b,c,d,want],j) =>
            '    if seed_lex_step('+[a,b,c,d].join(', ')+') neq '+want+' then return '+(j+1)+'; fi');
        const input = source+'\npub fnc main(): int {\n'+checks.join('\n')+'\n    return 0;\n}\n';
        const base = join(cwd,'batch'+i);
        writeFileSync(base+'.atto',input);
        const ir = run(compiler,[base+'.atto']);
        assert.match(ir,/define .*@main\(/);
        writeFileSync(base+'.ll',ir);
        run(clang,['-x','ir',base+'.ll','-o',base]);
        run(base,[]);
        console.log(JSON.stringify({i,count:cases.length,input:digest(input),ir:digest(ir),exe:digest(readFileSync(base))}));
    }
    // Link only the scalar fragment prefix. The seed has its own main.
    const scalar = readFileSync('src/scalar_codegen.atto','utf8');
    const boundary = scalar.indexOf('// Compiler-internal proof decision');
    assert(boundary > 0);
    const program = scalar.slice(0,boundary)+'\n'+source+'\n'+
        readFileSync('src/bootstrap_expression.atto','utf8')+'\n'+
        readFileSync('src/bootstrap_unit.atto','utf8')+'\n'+
        readFileSync('src/bootstrap_program.atto','utf8')+'\n'+
        readFileSync('src/bootstrap_precedence.atto','utf8');
    const expressions = [];
    for (let a=0;a<10;a++) for (let b=0;b<10;b++) for (const op of '+-*') {
        const value = op==='+' ? a+b : op==='-' ? a-b : a*b;
        expressions.push([a+op+b,value>63 ? -6 : 0xb0042 + (value & 127)*256]);
    }
    expressions.push([' 6 * 7\n',731714],['',-24],['1',-24],['1+',-24],['12+3',-3],
        ['2+34',-23],['1+2+',-23],['a+2',-1],['2+a',-2],['6/2',-22],['6*7\0',-22]);
    const checks = expressions.map(([str,want])=>{
        let state = '0';
        for (let j=0;j<str.length;j++) {
            state = 'seed_expr_feed('+state+', '+j+', '+str.charCodeAt(j)+')';
        }
        return ['seed_expr_finish('+state+')',want];
    });
    checks.push(['seed_expr_feed(0, 65536, 49)',-21],['seed_expr_feed(0, 0, -1)',-22],
        ['seed_expr_feed(341, 0, 48)',-20],['seed_expr_finish(341)',-20],
        ['seed_expr_feed(0, 65535, 49)',2],['seed_expr_feed(0, -1, 49)',-20]);
    const originalCount = checks.length;
    const extended = [];
    const packed = v => v < -64 ? -5 : v > 63 ? -6 : 0xb0042 + (v & 127)*256;
    // Independent precedence oracle over all ordered pairs of operators.
    for (const a of [0,12,63]) for (const b of [0,2,10]) for (const c of [1,3,11]) {
        for (const first of '+-*') for (const second of '+-*') {
            const apply = (x,op,y) => op==='+' ? x+y : op==='-' ? x-y : x*y;
            const value = second==='*' ? apply(a,first,b*c) : apply(apply(a,first,b),second,c);
            extended.push([a+first+b+second+c, packed(value)]);
        }
    }
    extended.push(['12 + 3 * 4',packed(24)],['5-2*3*4+9',packed(-10)],
        ['  00042\t ',packed(42)],['63',packed(63)],['64',-6],['0-64',packed(-64)],
        ['0-65',-5],['9999-9999',packed(0)],['10000',-31],['9999*2',-32],
        ['9999+9999-1',-32],['0-9999-9999',-32],['0*9999*9999',packed(0)],
        ['1 2',-30],['1 + 2 3',-30],['1++2',-30],['+1',-30],['1+',-24],
        ['',-24],['  ',-24],['1/2',-22],['2a',-30],['42\0',-22],['2**3',-30]);
    for (const [str,want] of extended) {
        let state = '0';
        for (let j=0;j<str.length;j++) {
            state = 'seed_prec_feed('+state+', '+j+', '+str.charCodeAt(j)+')';
        }
        checks.push(['seed_prec_finish('+state+')',want]);
    }
    checks.push(['seed_prec_finish(35184372088832)',-20],['seed_prec_finish(1)',-20],
        ['seed_prec_feed(0, 65536, 48)',-21],['seed_prec_feed(0, 0, -1)',-22],
        ['seed_prec_feed(-30, 0, 48)',-30],['seed_prec_finish(17592722964480)',-20]);
    for (let i=0;i<checks.length;i+=20) {
        const lines = checks.slice(i,i+20).map(([expr,want],j)=>
            '    if '+expr+' neq '+want+' then return '+(j+1)+'; fi');
        const input = program+'\npub fnc main(): int {\n'+lines.join('\n')+'\n    return 0;\n}\n';
        const base = join(cwd,'expression'+i);
        writeFileSync(base+'.atto',input);
        const ir = run(compiler,[base+'.atto']);
        assert.match(ir,/define .*@main\(/);
        writeFileSync(base+'.ll',ir);
        run(clang,['-x','ir',base+'.ll','-o',base]);
        run(base,[]);
        console.log(JSON.stringify({expression:i,count:lines.length,input:digest(input),ir:digest(ir),exe:digest(readFileSync(base))}));
    }
    // A compiler or linker that always returns a successful guest must fail.
    const control = join(cwd,'control');
    writeFileSync(control+'.atto',source+'\npub fnc main(): int { return seed_lex_step(0, 0, 0, 54); }\n');
    writeFileSync(control+'.ll',run(compiler,[control+'.atto']));
    run(clang,['-x','ir',control+'.ll','-o',control]);
    assert.equal(spawnSync(control,[],{cwd,timeout:5000}).status,2);
    console.log(JSON.stringify({cases:vectors.length,expressions:originalCount,extended:checks.length-originalCount,source:digest(source),compiler:expectedHash,control:2,self_hosted:false}));
} finally { rmSync(cwd,{recursive:true,force:true}); }
