#!/usr/bin/env bash
# Build one stdin-to-LLVM bootstrap driver, independent of the input program.
set -euo pipefail
compiler=$(realpath "${1:?supply oreslang-llvmc}")
pin=${2:?supply trusted compiler SHA256}
out=$(realpath -m "${3:?supply output path}")
cd "$(dirname "$0")/.."
[[ "$pin" =~ ^[0-9a-f]{64}$ && "$(sha256sum "$compiler" | cut -d' ' -f1)" == "$pin" ]]
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node bootstrap/embed_core.mjs > "$tmp/seed_core.h"
{
  sed '/^\/\/ Compiler-internal proof decision/,$d' src/scalar_codegen.atto
  cat src/bootstrap_lexer.atto src/bootstrap_precedence.atto src/bootstrap_unit.atto src/bootstrap_program.atto
} > "$tmp/unit.atto"
"$compiler" "$tmp/unit.atto" > "$tmp/unit.ll"
grep '^define ' "$tmp/unit.ll"
clang=${CLANG:-clang-18}
"$clang" -std=c11 -Wall -Wextra -Werror -I"$tmp" -c bootstrap/source_driver.c -o "$tmp/driver.o"
"$compiler" src/bootstrap_emit.atto > "$tmp/emit.ll"
grep -q '^define i64 @seed_emit_llvm(' "$tmp/emit.ll"
"${OPT:-opt-18}" -S -passes='internalize,globaldce' \
    -internalize-public-api-list=seed_emit_llvm "$tmp/emit.ll" -o "$tmp/output.ll"
"$clang" -std=c11 -Wall -Wextra -Werror -c bootstrap/emit_io.c -o "$tmp/io.o"
"$clang" "$tmp/driver.o" "$tmp/io.o" "$tmp/unit.ll" "$tmp/output.ll" -o "$out"
