# atto.scalar.v1

This experimental, backend-independent stack IR records one evaluated path
through a closed scalar expression. A consumer can check the types,
arithmetic, branch predicates and exact signed-LEB result with only C11.
The transcript is untrusted. Replay does not establish its relationship to a
source file or to native machine code. A producer must separately identify
the source, compiler revision and artifact. Untaken expressions are absent.

## Wire format

Use printable ASCII and LF after every line. Fields have one space between
them. The header is `atto.scalar.v1`. At most 8192 instructions follow,
each written as `type opcode value`. Values are canonical decimal signed
64-bit integers without a leading plus, redundant zeros or negative zero.
The two types are `i64` and `bool`. Boolean values are exactly 0 or 1.
An instruction pops operands in reverse source order, verifies its declared
result and pushes that typed result. Finish with `return i64` and EOF.
The only remaining stack item must be an integer whose canonical signed
LEB128 encoding matches the complete, separate result file.

| Opcode | Inputs in source order | Result |
| --- | --- | --- |
| const | none | declared literal |
| neg, pos | i64 | checked minus or identity |
| add, sub, mul | i64, i64 | checked i64 |
| div, rem | i64, i64 | quotient toward zero or signed remainder |
| xor | two of the same type | bitwise XOR on i64 or eager exclusive disjunction on bool, preserving the operand type |
| ashr | i64, i64 | sign-filling right shift, distance 0 through 63 |
| lt, le, gt, ge | i64, i64 | bool |
| eq, ne | two of the same type | bool |
| guard0, guard1 | bool, selected value | selected value, only when predicate matches the suffix |

Zero divisors and signed overflow are invalid. Minimum integer remainder
by -1 is zero. A guard records the original predicate, including for
`ifnot`, and checks the selected operand's type and value. It cannot
authenticate the omitted arm. For example, this transcript yields hex 2a.

```text
atto.scalar.v1
i64 const 40
i64 const 2
i64 add 42
return i64
```

## Reproduce

Run from the compiler root with a built bootstrap driver.

```sh
set -eu
cc -std=c11 -O2 tools/verify_scalar.c -o verify_scalar
printf '%s\n' 'pub fnc main(): int { return 40 + 2; }' > case.atto
"$DRIVER" --scalar-ir < case.atto > case.ir
"$DRIVER" --sleb < case.atto > case.sleb
./verify_scalar case.ir case.sleb
```

The verifier exits 0 on a match, 1 on invalid input and 2 for usage or
file-open errors. The bootstrap producer currently accepts one main with a
scalar return expression. It checks types even on unselected arms before
recording evaluated nodes. Unsupported imports, locals, calls, loops and
aggregates fail closed with -72, or an earlier frontend diagnostic. A
successful replay gives no evidence for those other operations.
