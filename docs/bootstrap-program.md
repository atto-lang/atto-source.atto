# Closed integer programs in the Stage 0 driver

Build the [source driver](bootstrap-source.md) once, then run the external
two-function fixture on a Linux host with Clang 15.

```sh
/tmp/atto-driver --program < tests/fixtures/calculate.atto > /tmp/calculate.ll &&
    clang-15 -x ir /tmp/calculate.ll -o /tmp/calculate &&
    /tmp/calculate
echo "$?"  # 42
```

The no-flag mode retains the original scalar profile. In --program mode the
source must define a public zero-argument main and may define helper functions
before or after it. Parameters and results require int. Each body has zero
or more sequential const bindings (optional int annotation), then one return.
Expressions support decimal literals, lexical names, calls, groups, unary
plus and minus, and left-associative +, - and * with multiplication first.
A direct negative decimal can spell the signed minimum. There are no effects,
branches, assignments or implicit conversions. Function names must be unique.
A local binding hides a same-named function. Calls are checked for existence
and arity even in unused helpers. Executed recursion is rejected.

The adapter folds the closed program with checked signed 64-bit operations.
The generated LLVM atto_entry returns the full result. The operating system
entry truncates it to i32, of which POSIX exit status exposes eight bits.
The --sleb mode writes only the canonical signed LEB128 bytes of the result.
Input rejection produces a JSON byte span on stderr and no stdout.

| Code | Meaning |
| --- | --- |
| -40 | Invalid syntax or missing public main |
| -50 | Resource limit |
| -51 | Duplicate declaration |
| -52 | Literal or arithmetic overflow |
| -53 | Unresolved name or call through an integer |
| -54 | Invalid argument count |
| -55 | Recursive evaluation |

Limits per input are 65536 bytes, 8192 expression nodes, 64 functions,
8 arguments, 64 slots per function including parameters, a depth limit
of 96 and 100000 evaluated nodes. Each process handles one input.

Atto supplies the scanner, keyword codes, operator precedence and signed
LEB128 group encoding. The temporary C adapter owns the Pratt parser, typed
integer arena, scopes, checked evaluator, buffers and LLVM template. This
does not qualify a self-hosted frontend or general LLVM code generator.
