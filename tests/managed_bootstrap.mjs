// Compare existing portable, nonzero process exits. Never reduce wider
// expectations modulo 256 or count a compiler invocation as a Java guest.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const [profile,root]=process.argv.slice(2);
assert(['java/jvm','graal/truffle'].includes(profile));
const direct=profile==='java/jvm';
const target=resolve(root,'target'), classes=join(target,'classes');
const cp=classes+':'+readFileSync(join(target,'classpath.txt'),'utf8').trim();
const cases=JSON.parse(readFileSync(new URL('./fixtures/bootstrap-contracts.json',import.meta.url))).scalar;
const expected=new Map([['canonical-add',42],['precedence',14],['parentheses',20],
    ['type-first-readonly',42],['typed-const-readonly',42],['inferred-const-readonly',42],
    ['pure-call',42],['type-first-parameter',42]]);
const hash=(data,algo='sha256')=>createHash(algo).update(data).digest('hex');
const run=(args,status)=>{
    const p=spawnSync('java',['--enable-native-access=ALL-UNNAMED',...args],
        {cwd:root,encoding:'utf8',timeout:45000});
    assert.ifError(p.error);
    assert.equal(p.status,status,p.stderr.slice(-1800)+' '+p.stdout.slice(-400));
    return p.stdout.trim();
};
for(const [id,status] of expected) {
    const matches=cases.filter(c=>c.id===id);
    assert.equal(matches.length,1,id);
    const [c]=matches;
    assert.equal(c.kind,'positive');
    assert.equal(c.expected_i64,String(status));
    const bytes=Buffer.from(c.source);
    assert.equal(hash(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1'),c.git_blob_sha1);
    const dir=mkdtempSync(join(tmpdir(),'atto-managed-'));
    try {
        const src=join(dir,'case.atto'), out=join(dir,'app'), log=join(dir,'classes.log');
        writeFileSync(src,bytes);
        const trace='-Xlog:class+load=info:file='+log;
        let artifact;
        if(direct) {
            const name=run(['-cp',cp,'dev.oreslang.compiler.StaticNominalAotCli',src,out],0);
            assert.match(name,/^dev\.oreslang\.generated\.Nominal_[A-Za-z0-9_]+$/);
            const code=readFileSync(join(out,name.replaceAll('.','/')+'.class'));
            assert.equal(code.readUInt32BE(),0xcafebabe);
            artifact=hash(code);
            run([trace,'-cp',out+':'+classes,name],status);
            const loads=readFileSync(log,'utf8');
            assert(loads.includes(name+' source:'));
            assert.doesNotMatch(loads,/com\.oracle\.truffle\.|org\.graalvm\.polyglot\.Context/);
        } else {
            run([trace,'-Dtruffle.UseFallbackRuntime=true','-Dpolyglot.engine.WarnInterpreterOnly=false',
                '-Dores.thread.native.path='+join(target,'native/liboresthread.so'),
                '-cp',cp,'dev.oreslang.launcher.OresMain','--platform=server',src],status);
            const loads=readFileSync(log,'utf8');
            assert.match(loads,/com\.oracle\.truffle\.api\.TruffleLanguage source:/);
            assert.match(loads,/\.OresLanguage source:/);
        }
        console.log(JSON.stringify({profile,id,source_sha256:hash(bytes),class_sha256:artifact,exit:status}));
    } finally {rmSync(dir,{recursive:true,force:true});}
}
console.log(profile,'matched',expected.size,'scalar exits');
