> **AI agent instructions (organization-wide):** Before working on code, issues, or pull requests, read and follow the [organization `AGENTS.md`](https://github.com/atto-lang/.github/blob/main/AGENTS.md), including its **merge-first stealth-development policy**. Honor any repository-local `AGENTS.md`, explicit holds, and GitHub-enforced rules.

# atto-source.atto — AttoLang self-hosted compiler

## Guest execution requirements

The proposed [Atto execution policy](https://github.com/atto-lang/atto-spec/pull/951) requires **full guest AOT** even during development and debugging. OresVM dispatches compiled entries. No Atto interpreter, first-use compilation or fallback is permitted. Reject unsupported paths before emitting executable code.

JIT may only optimize existing compiled paths or instrument authorized side effects such as logs and traces. Sealed images forbid both forms of JIT. Test the same artifact with JIT disabled first. Compare results, errors, application effects and cleanup after enabling and removing optional probes. Qualify guest and process zero-GC separately.

**Dependency linkage and call dispatch are independent.** Static linkage includes a dependency in the image. Dynamic linkage binds an authenticated, ABI-compatible precompiled module before its initializers run. Either can use a fixed call target or select among admitted compiled targets at runtime. For example, a shared library can export one fixed function, and a static executable can use a vtable. Mixed linkage chooses per dependency. Sealed builds require static guest linkage but still permit closed dynamic dispatch. Neither choice authorizes runtime compilation or live rebinding. Only actors may upgrade under the separate generation protocol. See [package linkage](https://github.com/atto-lang/atto-spec/blob/main/language/package-linkage-profiles-v1.md).

Bind each bootstrap stage to its compiler and emitted image. Run that image independently. Seed execution cannot establish self-hosting or full-language coverage.


The dedicated repository for a compiler implemented **in AttoLang itself**.

**Status: Stage-0 bounded scalar native guest execution VERIFIED; NOT SELF-HOSTED.** A pinned LLVM compiler snapshot compiled and executed the actual Atto-authored seed and 324 scalar guest checks on a private GitHub runner. No general Atto-written compiler CLI, Stage-1 compiler, Stage-2 recompilation or Stage-3 fixed-point proof exists. See [executed native evidence](docs/STAGE0_NATIVE_EVIDENCE.md).

Specification and requirements: [atto-spec#70](https://github.com/atto-lang/atto-spec/issues/70).

The [bootstrap driver](docs/bootstrap-program.md#compile-only-and-library-modes) can emit an executable module without evaluating it or a library without a main function. Its [frontend rebuild](docs/bootstrap-program.md#rebuilding-the-scalar-frontend) includes the Atto scanner. The parser and type checker still depend on C, and the emitter still needs the external seed compiler.

## Distinct backend responsibilities

- **atto-source.atto (this repository):** portable compiler frontend, independent typed HIR/MIR, verifier, optimization, and code generators authored in `.atto`; eventual Stage-1/2/3 self-compilation.
- **atto-source.llvm:** native LLVM AOT compiler and possible trusted Stage-0 bootstrap tool.
- **atto-source.java:** direct JVM bytecode implementation.
- **atto-source.graal:** separate Graal/Truffle implementation.
- **atto-source.forge:** independent native C++20 engine; not the Atto-authored self-hosted compiler.
- **atto-source.cranelift:** independent native backend with experimental JIT work.

No runtime/JIT fallback from a non-Atto compiler may be hidden in a release labeled self-hosted. Stage 0 may use an external trusted compiler; subsequent compiler stages must be compiled by the Atto-authored compiler itself.

## Current repository layout

```text
src/scalar_codegen.atto       Atto-written, bounded code emission kernel
tests/scalar_seed_model.rs    Host-only Rust reference (NOT an Atto guest test)
tests/scalar_seed_wasm.test.mjs  Real Wasm VM execution from JS HOST model

tests/README.md              How to run and interpret the host test
docs/BOOTSTRAP_GATES.md      Stage-0/1/2/3 milestone and evidence policy
docs/SCALAR_SEED_CONTRACT.md  Exact scalar fragment ABI and diagnostics
.github/workflows/           Host-model test workflow (not a self-hosting proof)
```

## Source kernel

`compile_ascii_triplet` currently accepts three ASCII character codes for
`digit op digit`, where `op` is `+`, `-`, or `*`. It emits a packed
three-byte **Wasm instruction fragment**:
`0x42 <one-byte signed-LEB128 i64> 0x0b`.
The result must lie in [-64, 63]; malformed input is rejected with negative
error codes. These bytes are **not an executable Wasm module**.
This is not yet a general lexer, parser, compiler CLI, typechecker,
borrow checker or LLVM/Wasm binary emitter.

The `main` smoke entry evaluates `6*7` and returns native exit status 42.
This was **actually compiled and executed** with the pinned LLVM Stage-0
compiler (with real Clang 15 linking); the test then executed 324 scalar
checks in eight generated Atto guest programs. This proves only the bounded
seed profile, not arbitrary program compilation or compiler self-hosting.
See [run 44174328233](https://github.com/atto-co/atto-ci/actions/runs/44174328233).

## Host-only reference checks

With the Rust toolchain installed:

```sh
rustc --edition 2021 --test tests/scalar_seed_model.rs -o /tmp/atto-seed-model
/tmp/atto-seed-model
```

These test the arithmetic and byte-encoding *model only*, not the Atto source.
Run `node --test tests/scalar_seed_wasm.test.mjs` to validate all 300 digit/operator pairs using independently generated and actually executed WebAssembly modules. These are still host-generated Wasm guests, **not Atto-compiled guests**.

Neither test may be reported as self-hosting, Atto frontend parity, or actual `.atto` guest execution evidence.

## Promotion criteria

1. **Stage-0 scalar proof completed (pinned snapshot only):** a real native LLVM compiler compiled and executed this kernel with 324 positive/negative and extreme-input tests; see [evidence](docs/STAGE0_NATIVE_EVIDENCE.md). Repeat against current LLVM head separately.
2. Build a real Atto-authored compiler CLI that reads source files, performs lexical/semantic checks, and emits executable target artifacts.
3. Stage 1 compiles its entire own source to Stage 2; Stage 2 compiles to Stage 3, with independently checked semantics and reproducibility.
4. Record actual executed CI steps, exact source tree / toolchain / artifact identities and independent Java/LLVM differential tests.

Unsupported features must fail closed; no pass may be inferred from skipped tests or `steps=[]`.

## Provenance

The seed files were migrated by exact Git blob SHA from
[atto-source.llvm PR #26](https://github.com/atto-lang/atto-source.llvm/pull/26).
That older staging PR was closed without merging once the dedicated repository was established. This preserves file content; it is **not a cross-repository
commit-history transfer**.

Prefer canonical `.atto` source and snake_case names. New cross-backend
semantics belong in [atto-spec](https://github.com/atto-lang/atto-spec).

## Canonical AttoLang naming and specification

This is the canonical [atto-source.atto](https://github.com/atto-lang/atto-source.atto) home. Use `.atto` source, `atto-*` names, and `https://github.com/atto-lang/atto-source.atto.git` for Git remotes. Historical naming is not part of current usage documentation.

- **Normative contract:** [atto-spec](https://github.com/atto-lang/atto-spec), including the versioned ownership, borrowing, equality, lifetime, effects and module-constant contracts. New implementation work must use these specs, not old backend examples.
- **Guest parity:** [atto-platform-conformance](https://github.com/atto-lang/atto-platform-conformance) and [atto-compilers-parity-testing](https://github.com/atto-lang/atto-compilers-parity-testing). Pin the exact source/tree and toolchain; distinguish passed, failed, unsupported and not-executed outcomes.
- **Shared and target requirements:** [atto-common-source](https://github.com/atto-lang/atto-common-source) and [atto-target-profiles](https://github.com/atto-lang/atto-target-profiles). Parser-only acceptance and host-only tests do not prove guest execution.

<!-- shared-stdlib:begin -->
## Shared core, alloc and std source

Portable library code for this compiler is maintained once in
[atto-lang/atto-common-source/stdlib](https://github.com/atto-lang/atto-common-source/tree/main/stdlib)
and shared by every `atto-source.*` compiler. The target is that 50–80% of this
repository's `core`, `alloc` and `std` code comes from there
([plan](https://github.com/atto-lang/atto-common-source/blob/main/docs/STDLIB_SHARING_PLAN_V1.md)).

* **Write new portable library code in atto-common-source, not here.** That covers
  algorithms, data structures, policies, codecs and checked arithmetic written in Atto.
  This repository keeps only compiler-specific code: compiler primitive bindings,
  runtime adapters, backend-only exports (an `extension`) and workarounds for a
  language feature this compiler lacks (a `variant_reason` naming the feature).
* **Files listed in [`vendor/atto-stdlib/lock.json`](vendor/atto-stdlib/lock.json) are
  pinned copies.** Fix them in atto-common-source, then update the pin. CI rejects
  local edits to them.
* Before adding a library file, check whether atto-common-source already has it.
  Never copy a library file from another compiler. Move it to atto-common-source instead.

```sh
T=../atto-common-source/tools/atto-stdlib/Cargo.toml
cargo run -q --manifest-path "$T" -- --compiler . sync --upstream ../atto-common-source --revision <common-commit>
cargo run -q --manifest-path "$T" -- --compiler . check --upstream ../atto-common-source
cargo run -q --manifest-path "$T" -- --compiler . ratio --list 20   # shared fraction and largest local files
```

Pinned at atto-common-source `c31395cf`: 13 shared units (including an existing
compatibility extension) and two explicitly documented local variants. The
bootstrap embeds the core math, hash and cell modules alongside identity,
byte bounds and size arithmetic, with separately selected allocation and
hosted policy units. The library line-share report is 82.86%.
For extensions, variants and the lock format, see
[shared core, alloc and std source](https://github.com/atto-lang/atto-common-source/blob/main/docs/SHARED_STDLIB.md).
<!-- shared-stdlib:end -->
