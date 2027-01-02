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
node bootstrap/frontend.mjs "$tmp"
"$compiler" "$tmp/seed.atto" > "$tmp/unit.ll"
grep '^define ' "$tmp/unit.ll"
clang=${CLANG:-clang-18}
"$clang" -std=c11 -Wall -Wextra -Werror -I"$tmp" -c bootstrap/source_driver.c -o "$tmp/driver.o"
"$compiler" src/bootstrap_emit.atto > "$tmp/emit.ll"
grep -q '^define i64 @seed_emit_llvm(' "$tmp/emit.ll"
"${OPT:-opt-18}" -S -passes='internalize,globaldce' \
    -internalize-public-api-list=seed_emit_llvm "$tmp/emit.ll" -o "$tmp/output.ll"
"$clang" -std=c11 -Wall -Wextra -Werror -c bootstrap/emit_io.c -o "$tmp/io.o"
"$clang" "$tmp/driver.o" "$tmp/io.o" "$tmp/unit.ll" "$tmp/output.ll" -o "$tmp/stage0"

# Only the frontend is rebuilt here. The C driver, IO and separately
# compiled Atto emitter remain shared dependencies of these executables.
"$clang" -std=c11 -Wall -Wextra -Werror -I"$tmp" -DREBUILT_FRONTEND \
    -c bootstrap/source_driver.c -o "$tmp/rebuilt.o"
for stage in 1 2 3; do
    "$tmp/stage$((stage-1))" --library < "$tmp/unit.atto" > "$tmp/stage$stage.ll"
    "$clang" "$tmp/rebuilt.o" "$tmp/io.o" "$tmp/stage$stage.ll" "$tmp/output.ll" -o "$tmp/stage$stage"
done
cmp "$tmp/stage1.ll" "$tmp/stage2.ll"
cmp "$tmp/stage2.ll" "$tmp/stage3.ll"
sha256sum "$tmp"/stage{1,2,3}.ll
# Run the last linked driver too. Compile unrelated external input and check
# its result independently before publishing the executable.
"$tmp/stage3" --compile < tests/fixtures/calculate.atto > "$tmp/probe.ll"
"$clang" "$tmp/probe.ll" -o "$tmp/probe"
status=0
"$tmp/probe" || status=$?
test "$status" -eq 42
cp "$tmp/stage3" "$out"
