# Draft: Extend self-hosted seed with staged bootstrap equivalence

Preserve verified 324 scalar guest checks and do not label Stage 0 self-hosted. Next increment: implement bounded tokenizer/parser in actual .atto source for multi-digit signed integer expressions with explicit overflow and invalid token handling, then emit complete executable Wasm module rather than a fragment. Use external bootstrap pinned by tree and toolchain, compare bytes or normalized module semantics with independent Rust reference and run produced guest. Stage 1 requires a real compiler CLI; Stage 2 requires compiling it with itself; Stage 3 compares reproducible stage outputs and independently executes corpus. Host model is separate. Coordinate bootstrap scope with atto-spec #70.

## Dependencies and gates
See [benchmark protocol](https://github.com/atto-lang/atto-benchmarks/pull/16), [syntax agreement](https://github.com/atto-lang/atto-spec/pull/522) and [evidence admission](https://github.com/atto-lang/atto-platform-conformance/pull/1264). Reconcile existing Atto and legacy work before coding. Exact-head execution required; this is a draft design, not tested support.
