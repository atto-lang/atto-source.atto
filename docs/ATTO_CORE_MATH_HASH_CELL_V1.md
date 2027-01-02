# Shared core math, hash and cell in the Atto bootstrap

The three `library/atto.core/*.atto` modules are pinned from
`atto-common-source` and keep their existing paths and public declarations.
The Python source test verifies their Git blob identities and golden integer
and byte-fold vectors. The build verifies canonical source bytes before
extracting each declared module's member bodies for the registered imports
`core.math`, `core.hash` and `core.cell`.

`core/math` implements total signed integer min/max/signum/closed bounds.
`core/hash` uses a bounded five-step, noncryptographic polynomial fold modulo
1,000,000,007. The five descending conditional subtractions avoid division
and loop lowering in the bounded bootstrap profile.
`core/cell` supplies pure borrow-state admission predicates. Compiler ownership,
root identity, generation and lifetime still gate actual loans and mutable storage.

The external Stage-0 guest test (`tests/freestanding-core-stage0-guest.mjs`)
checks the source pin, stages the three declarations with the historical
math/hash/cell guest, and executes its 31 checks through emitted WebAssembly.
The bootstrap source driver test also exercises the fixture through the
registered built-in imports. The native-driver origin workflow builds that
driver from Atto sources with the LLVM compiler. The host C projection
provides separate local checks of the compiler adapter.

Full self-hosting still requires Stage 1→2→3 reproducible rebuilds and
compiler-enforced borrow, overflow and import conformance.
