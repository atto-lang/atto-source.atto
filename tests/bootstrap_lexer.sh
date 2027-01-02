#!/usr/bin/env bash
# Host projection of the restricted integer subset. No Atto compiler is run.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node bootstrap/embed_core.mjs > "$tmp/seed_core.h"
sed -E 's@//.*@@; s/^pub //; s/^fnc ([a-z_]+)\((.*)\): int/int64_t \1(\2)/; s/\bint\b/int64_t/g; s/val kind: int64_t/const int64_t kind/; s/if (.*) then/if (\1) {/; s/ eq / == /g; s/ neq / != /g; s/\bfi\b/}/g' src/bootstrap_lexer.atto > "$tmp/lexer.h"
"${CC:-cc}" -std=c11 -Wall -Wextra -Werror -fsanitize=undefined -fno-sanitize-recover=all -I"$tmp" tests/bootstrap_lexer.c -o "$tmp/test"
"$tmp/test"

# Exercise the extended grammar on every host CI run.
# Extract the same scalar source prefix used by the native suite.
{
  sed '/^\/\/ Compiler-internal proof decision/,$d' src/scalar_codegen.atto
  cat src/bootstrap_precedence.atto src/bootstrap_unit.atto src/bootstrap_program.atto
} | sed -E 's@//.*@@; s/^pub //; s/^fnc ([a-z_0-9]+)\((.*)\): int/int64_t \1(\2)/; s/\bint\b/int64_t/g; s/val ([a-z_]+): int64_t/const int64_t \1/g; s/if (.*) then/if (\1) {/; s/ eq / == /g; s/ neq / != /g; s/ ashr / >> /g; s/\bfi\b/}/g; s/Integer\.rem\(([^,]+), ([0-9]+)\)/((\1) % \2)/g' > "$tmp/precedence.h"
"${CC:-cc}" -std=c11 -Wall -Wextra -Werror -fsanitize=undefined -fno-sanitize-recover=all -I"$tmp" tests/bootstrap_precedence.c -o "$tmp/precedence"
"$tmp/precedence"

printf '#include <stdint.h>\n#include "lexer.h"\n#include "precedence.h"\n' > "$tmp/projected.c"
# Map only the emitter's literal and integer print calls for the host test.
# LLVM predicates inside printed literals must retain their original spelling.
{
  echo '#include "bootstrap/emit_io.c"'
  sed -E '/^pub fnc main/,$d
    s/^pub //
    s/^fnc ([a-z_]+)\((.*)\): int/int64_t \1(\2)/
    s/\bint\b/int64_t/g
    s/if (.*) then/if (\1) {/
    /^[[:space:]]*stdio\.(print|println)\("/!s/ eq / == /g
    /^[[:space:]]*stdio\.(print|println)\("/!s/ neq / != /g
    s/^    else$/    } else {/
    s/\bfi\b/}/g
    s/stdio.println\(([a-z_]+)\);/ores_string_print_i64(\1,1);/
    s/stdio.print\(([a-z_]+)\);/ores_string_print_i64(\1,0);/
    s/stdio.println\((".*")\);/ores_string_print(ores_string_static_literal(\1,sizeof(\1)-1),1);/
    s/stdio.print\((".*")\);/ores_string_print(ores_string_static_literal(\1,sizeof(\1)-1),0);/' src/bootstrap_emit.atto
} > "$tmp/emit.c"
"${CC:-cc}" -std=c11 -Wall -Wextra -Werror -fsanitize=undefined -fno-sanitize-recover=all -I. -I"$tmp" "$tmp/emit.c" "$tmp/projected.c" bootstrap/source_driver.c -o "$tmp/driver"
node tests/source_driver.mjs "$tmp/driver"
