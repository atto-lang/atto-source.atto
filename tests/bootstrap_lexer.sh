#!/usr/bin/env bash
# Host projection of the restricted integer subset. No Atto compiler is run.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sed -E 's/^pub //; s/^fnc ([a-z_]+)\((.*)\): int/int64_t \1(\2)/; s/\bint\b/int64_t/g; s/val kind: int64_t/const int64_t kind/; s/if (.*) then/if (\1) {/; s/ eq / == /g; s/ neq / != /g; s/\bfi\b/}/g' src/bootstrap_lexer.atto > "$tmp/lexer.h"
"${CC:-cc}" -std=c11 -Wall -Wextra -Werror -fsanitize=undefined -fno-sanitize-recover=all -I"$tmp" tests/bootstrap_lexer.c -o "$tmp/test"
"$tmp/test"
