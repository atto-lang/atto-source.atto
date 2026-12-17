// Independent HOST model only: no Atto source compiler is invoked.
// Run: node --test tests/migration_multibyte_leb.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
const MIN = -(1n << 63n), MAX = (1n << 63n) - 1n;
function sleb(value) {
  if (typeof value !== 'bigint' || value < MIN || value > MAX) throw new RangeError('i64 required');
  const out = [];
  for (;;) {
    const low = Number(value & 127n);
    value >>= 7n;
    const done = (value === 0n && (low & 64) === 0) || (value === -1n && (low & 64) !== 0);
    out.push(done ? low : low | 128);
    if (done) return out;
  }
}
function run(value) {
  const imm = sleb(value);
  const body = [0, 0x42, ...imm, 0x0b];
  const bytes = Uint8Array.from([
    0,97,115,109,1,0,0,0, 1,5,1,0x60,0,1,0x7e,
    3,2,1,0, 7,8,1,4,109,97,105,110,0,0,
    10,body.length+2,1,body.length,...body,
  ]);
  assert.ok(WebAssembly.validate(bytes));
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports.main();
}
test('canonical signed LEB boundaries and executable host-generated modules', () => {
  for (const [value, bytes] of [[-65n,[191,127]],[-64n,[64]],[-1n,[127]],[0n,[0]],[63n,[63]],[64n,[192,0]],[127n,[255,0]],[128n,[128,1]]]) {
    assert.deepEqual(sleb(value), bytes);
    assert.equal(run(value), value);
  }
  for (const value of [MIN, MIN+1n, MAX-1n, MAX, -8193n, -8192n, 8191n, 8192n]) {
    assert.ok(sleb(value).length <= 10);
    assert.equal(run(value), value);
  }
});
test('overflow and non-integer inputs reject rather than wrapping', () => {
  for (const value of [MIN-1n, MAX+1n, 42, '42', null]) assert.throws(() => sleb(value), RangeError);
});
