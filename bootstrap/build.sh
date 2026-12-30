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
{
  sed '/^\/\/ Compiler-internal proof decision/,$d' src/scalar_codegen.atto
  cat src/bootstrap_lexer.atto src/bootstrap_precedence.atto src/bootstrap_unit.atto src/bootstrap_program.atto
} > "$tmp/unit.atto"
"$compiler" "$tmp/unit.atto" > "$tmp/unit.ll"
grep '^define ' "$tmp/unit.ll"
clang=${CLANG:-clang-15}
"$clang" -std=c11 -Wall -Wextra -Werror -c bootstrap/source_driver.c -o "$tmp/driver.o"
"$clang" "$tmp/driver.o" "$tmp/unit.ll" -o "$out"
