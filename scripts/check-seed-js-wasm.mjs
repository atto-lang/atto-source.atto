// Run from atto-source.atto with a trusted sibling checkout:
// node scripts/check-seed-js-wasm.mjs ../atto-source.js/src/program-v2.mjs
// This is a JS bootstrap cross-check, not a self-hosted stage.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

if (!process.argv[2]) throw Error('Expected path to trusted JS program-v2.mjs');
const {compileProgramV2} = await import(pathToFileURL(process.argv[2]));
const code = compileProgramV2(readFileSync(new URL('../src/scalar_codegen.atto', import.meta.url), 'utf8'));
const seed = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
assert.equal(seed.main(), 42n);
const min = -(1n << 63n), max = ~min;
for (const x of [min, -65n, 64n, max]) {
  assert.equal(seed.signed_leb128_byte(x), -1001n);
  assert.equal(seed.evaluate_digit_binary(x, 1n, 0n), -1000n);
  assert.equal(seed.evaluate_digit_binary(0n, 1n, x), -1000n);
}
for (let x = -64n; x <= 63n; x++) {
  assert.equal(seed.signed_leb128_byte(x), x & 127n);
}
let ran = 0, rejected = 0;
for (let a = 0n; a <= 9n; a++) for (let b = 0n; b <= 9n; b++) {
  for (const [op, expected] of [[43n,a+b], [45n,a-b], [42n,a*b]]) {
    const packed = seed.compile_ascii_triplet(a+48n, op, b+48n);
    if (expected > 63n) {
      assert.equal(packed, -6n);
      rejected++;
      continue;
    }
    assert.ok(packed >= 0n && packed <= 0xffffffn);
    // () -> i64, export f. Copy the seed's entire body after the local count.
    const bytes = new Uint8Array([
      0,97,115,109,1,0,0,0, 1,5,1,96,0,1,126, 3,2,1,0,
      7,5,1,1,102,0,0, 10,6,1,4,0,
      Number(packed & 255n), Number((packed >> 8n) & 255n), Number(packed >> 16n)
    ]);
    const {instance} = await WebAssembly.instantiate(bytes);
    assert.equal(instance.exports.f(), expected);
    ran++;
  }
}
assert.equal(ran + rejected, 300);
console.log({ran, rejected});
