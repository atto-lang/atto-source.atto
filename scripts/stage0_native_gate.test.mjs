// These are validation tests of the Stage-0 runner's failure behavior.
// They do NOT compile/execute Atto source and are NOT self-hosting proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const script = fileURLToPath(new URL('./stage0_native_gate.mjs', import.meta.url));
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const blobSha = b => crypto.createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex');

const runGate = args => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 5000 });
function notVerified(result) {
  assert.equal(result.status, 2);
  const evidence = JSON.parse(result.stderr);
  assert.equal(evidence.result, 'not-verified');
  assert.equal(evidence.native_guest_executed, false);
  assert.equal(evidence.self_hosted, false);
  assert.equal(result.stdout, '');
}

test('missing real compiler pin rejects, never reports a guest pass', () => {
  notVerified(runGate([]));
});

test('invalid pin syntax rejects before touching files', () => {
  notVerified(runGate([
    '--compiler=/does-not-exist',
    '--compiler-sha256=bad',
    '--source=/does-not-exist',
    '--source-blob=bad',
  ]));
});

test('wrong compiler SHA-256 rejects before executing the compiler', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'atto-stage0-gate-test-'));
  try {
    const fake = path.join(dir, 'not-a-compiler');
    const source = path.join(dir, 'seed.atto');
    const content = Buffer.from('some Atto source\n');
    writeFileSync(fake, '#!/bin/sh\nexit 0\n');
    writeFileSync(source, content);
    const r = runGate([
      '--compiler=' + fake,
      '--compiler-sha256=' + '0'.repeat(64),
      '--source=' + source,
      '--source-blob=' + blobSha(content),
    ]);
    notVerified(r);
    assert.match(r.stderr, /Compiler SHA-256 mismatch/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('wrong source Git blob SHA rejects even with pinned compiler bytes', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'atto-stage0-source-test-'));
  try {
    const fake = path.join(dir, 'not-a-compiler');
    const source = path.join(dir, 'seed.atto');
    const executableBytes = Buffer.from('#!/bin/sh\nexit 0\n');
    writeFileSync(fake, executableBytes);
    writeFileSync(source, Buffer.from('something\n'));
    const r = runGate([
      '--compiler=' + fake,
      '--compiler-sha256=' + sha256(executableBytes),
      '--source=' + source,
      '--source-blob=' + '0'.repeat(40),
    ]);
    notVerified(r);
    assert.match(r.stderr, /Atto seed Git blob SHA mismatch/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unknown, malformed and duplicate options fail closed before pin or file access', () => {
  for (const [args, message] of [
    [['--quantity-seeed=1'], /Unknown qualification option/],
    [['--compiler'], /Malformed qualification option/],
    [['--compiler=/one', '--compiler=/two'], /Duplicate qualification option/],
    [['--quantity-seed=1', '--quantity-seed=0'], /Duplicate qualification option/],
    [['--contract-seed='], /Empty qualification option/],
    [['--quantity-seed=true'], /Qualification profile must be 0 or 1/],
    [['--contract-seed=2'], /Qualification profile must be 0 or 1/],
    [['--compiler-source-commit=abc'], /Invalid compiler source commit/],
    [['--constructor=1'], /Unknown qualification option/],
  ]) {
    const r = runGate(args);
    notVerified(r);
    assert.match(r.stderr, message);
  }
});

test('explicit profile 0 or 1 remains valid and still requires real pins', () => {
  for (const quantity of ['0', '1']) for (const contract of ['0', '1']) {
    const r = runGate(['--quantity-seed=' + quantity, '--contract-seed=' + contract]);
    notVerified(r);
    assert.match(r.stderr, /Missing --compiler/);
  }
});

test('pinned malformed UTF-8 source fails before compiler execution', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'atto-stage0-utf8-test-'));
  try {
    const fake = path.join(dir, 'not-a-compiler');
    const source = path.join(dir, 'seed.atto');
    const executableBytes = Buffer.from('#!/bin/sh\nexit 0\n');
    const bad = Buffer.from([0xc0, 0x80]);
    writeFileSync(fake, executableBytes);
    writeFileSync(source, bad);
    const r = runGate([
      '--compiler=' + fake,
      '--compiler-sha256=' + sha256(executableBytes),
      '--source=' + source,
      '--source-blob=' + blobSha(bad),
    ]);
    notVerified(r);
    assert.match(r.stderr, /UTF-8/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
