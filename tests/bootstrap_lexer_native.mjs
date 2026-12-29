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
    // A compiler or linker that always returns a successful guest must fail.
    const control = join(cwd,'control');
    writeFileSync(control+'.atto',source+'\npub fnc main(): int { return seed_lex_step(0, 0, 0, 54); }\n');
    writeFileSync(control+'.ll',run(compiler,[control+'.atto']));
    run(clang,['-x','ir',control+'.ll','-o',control]);
    assert.equal(spawnSync(control,[],{cwd,timeout:5000}).status,2);
    console.log(JSON.stringify({cases:vectors.length,source:digest(source),compiler:expectedHash,control:2,self_hosted:false}));
} finally { rmSync(cwd,{recursive:true,force:true}); }
