// Complete, ordered scalar frontend sources. The initial compiler builds the
// scalar functions. Each driver compiles those and the byte-view scanner.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const sources = [
    'src/bootstrap_lexer.atto',
    'src/bootstrap_unit.atto',
    'src/bootstrap_program.atto',
    'src/bootstrap_precedence.atto'
];
// The scalar imports use only integers. On rebuilt stages the linker
// verifies each public name and its full signature, including the result.
const imports = {
    seed_lex_step:4, seed_comment_step:2, seed_program_step:4, seed_program_word:1,
    seed_unit_word:1, seed_unit_step:2, seed_prec_feed:3, seed_prec_finish:1,
    seed_binding_mode:2, seed_binary_type:3, seed_arm_type:3, seed_return_flow:3,
    seed_call_limit:0, seed_loop_limit:0, seed_loop_admit:2, seed_infix_power:1,
    seed_decimal_step:3, seed_sleb_group:1, seed_sleb_tail:1
};
const out=process.argv[2];
assert(out);
const scan='src/bootstrap_scan.atto';
const chunks=[...sources,scan].map(path=>readFileSync(path));
for (const [i,bytes] of chunks.entries()) {
    assert.equal(bytes.at(-1),10,(sources[i]??scan)+' needs a final newline');
}
const unit=Buffer.concat(chunks);
assert(unit.length<=65536,'frontend exceeds 64 KiB');
writeFileSync(join(out,'seed.atto'),Buffer.concat(chunks.slice(0,-1)));
writeFileSync(join(out,'unit.atto'),unit);
const api=[];
for (const [name,arity] of Object.entries(imports)) {
    api.push('#ifdef REBUILT_FRONTEND',
        '#define '+name+' atto_'+name+'__'+'i'.repeat(arity)+'_i',
        '#endif',
        'extern int64_t '+name+'('+(arity?Array(arity).fill('int64_t').join(','):'void')+');');
}
writeFileSync(join(out,'seed_api.h'),api.join('\n')+'\n');
