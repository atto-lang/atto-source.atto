# Closed integer programs in the Stage 0 driver

Build the [source driver](bootstrap-source.md) once, then run the external
two-function fixture on a Linux host with Clang 18.

```sh
/tmp/atto-driver --program < tests/fixtures/calculate.atto > /tmp/calculate.ll &&
    clang-18 -x ir /tmp/calculate.ll -o /tmp/calculate &&
    /tmp/calculate
echo "$?"  # 42
```

The no-flag mode retains the original scalar profile. In --program mode the
source must define a public zero-argument main and may define helper functions
before or after it. Helpers accept int or bool parameters and results. Each body has zero
or more statements and a final return unless every path already returns.
Expressions support decimal literals, lexical names, calls, groups, unary
plus and minus, and left-associative +, -, * and / with multiplication and division first.
A direct negative decimal can spell the signed minimum. There are no implicit conversions. Function names must be unique.
A local binding hides a same-named function. Calls are checked for existence
and arity even in unused helpers. Direct and mutual recursion are supported.

The adapter evaluates the closed program with checked signed 64-bit operations
before emission to reject invalid input. The --program backend independently
walks the AST in postorder. Each function gets an internal LLVM definition,
with SSA parameters and fixed aliases. Mutable cells are allocated once per
function invocation, even for declarations in loops. Calls use the resolved function
index. Add, subtract, multiply and negation use signed overflow intrinsics and
trap on overflow. The evaluated value is used only for --sleb output.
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
| -55 | Call depth exceeded |
| -60 | Zero divisor in division or remainder |
| -67 | A module path starts with the name of a local or parameter |

Limits per input are 65536 bytes, 8192 expression and statement nodes, 64 functions,
8 arguments, 64 binding slots per function including parameters, an expression depth limit
of 96 per invocation and 100000 evaluator steps. Each process handles one input.

Atto supplies the scanner, keyword codes, operator precedence and signed
LEB128 group encoding. The temporary C adapter owns the Pratt parser, typed
integer arena, scopes, checked evaluator and buffers. This
does not qualify a self-hosted frontend or general LLVM code generator.

The --program LLVM emitter is authored in src/bootstrap_emit.atto.
The pinned frontend requires a synchronous main for stdio. LLVM opt-18
internalizes other definitions and removes the unused root before linking.
Set OPT to the matching LLVM opt binary if necessary. The single-use C
output adapter implements only literal, integer formatting and immediate
print operations. It buffers at most 2 MiB before publishing. It is
unsuitable for escaping string handles or concurrent output. Output failure has code -56. The original
no-flag mode continues to use the older C wrapper.

## Scalar local bindings

The program profile accepts inferred, prefix-typed, colon-typed and
name-first as-typed integer declarations. Type-first int is implicit const.
The @ shorthand admits optional whitespace. val and const mut are fixed
bindings with identical scalar behavior. A redundant val mut emits one
redundant_mut warning pointing to mut. This profile has no mutable interior
for integers.

A second let in the same scope shadows a let. The initializer reads the old
environment. Use `set x <- expr` to replace a let. Both `set x = expr` and bare
assignment are rejected. Mixed qualifier collisions are conservatively rejected.
Parameters are fixed. Each declaration consumes a slot. A set reuses the existing slot. Code -57 denotes replacement of a fixed or missing name. An
earlier initializer still executes if its result is subsequently shadowed.
The profile does not implement set! or reference types.

## Boolean values and conditional expressions

The program profile checks int and bool locals, parameters, arguments and
returns. The public main still returns int. A bool has a distinct source
type and uses a canonical 0 or 1 at the internal i64 ABI. Code -58 indicates
a type mismatch. Equality (eq, ==, neq) requires two operands of the same
type. Ordering (<, <=, >, >=) requires integers.

```atto
fnc choose(int a, int b): int {
    return if a < 0 then b else b + 1 fi;
}
pub fnc main(): int {
    return choose(0, 41);
}
```

The predicate must be bool. Both arms must have the same type and pass
name resolution and type checking, even in an unused function. The
evaluator evaluates the predicate once, then only the selected arm.
ifnot and unless reverse the branch decision. The LLVM emitter branches
to distinct blocks and merges through phi. Dedicated exit blocks preserve
predecessors when an arm contains another conditional. An overflow in
an unselected arm cannot trap. The subset excludes elif and ternaries.

## Imperative blocks and bounded pretest loops

Use nested brace blocks for while, if, ifnot and unless. A conditional
statement can also use the form `if condition do ... else ... fi`.
The else arm is optional. The body admits local declarations, multiple
sequential set operations, conditionals and nested loops. Block names
expire at the closing delimiter. Writes to visible outer let bindings
persist. The block nesting limit is 32.

```atto
pub fnc main(): int {
    let i = 0;
    let sum = 0;
    while i < 10 {
        set i <- i + 1;
        if i eq 2 do continue; fi
        if i > 5 { break; }
        set sum <- sum + i;
    }
    return sum;
}
```

This returns 13. A break exits the nearest loop and a continue transfers
to its latch. Either transfer outside a loop fails with -59. Skipped
statements are still type-checked. A while predicate must be bool and
is evaluated before each iteration. Each loop invocation has a separate
4096-entry limit, including iterations ending in continue. A false test
after entry 4096 succeeds. Attempting entry 4097 fails with -50 during
closed evaluation and traps in native code. The evaluator also enforces
an overall work limit. The runtime bound is per loop, not a global limit
on nested work. Unbraced while bodies are unsupported.

### Early returns

A return inside a conditional or loop exits the current function immediately.
The expression must match the declared result type, even in dead code.
Both arms of a conditional must guarantee return to remove the need for a
fallback. A loop alone never suffices, even with a literal true predicate.

```atto
fnc find(int limit): int {
    let i=0;
    while i<limit {
        if i eq 3 {return i;}
        set i <- i+1;
    }
    return -1;
}
```

The Atto emitter starts a fresh unreachable block after each nested return
so later statements can still be emitted and checked. When every path
returns, the final join ends in LLVM unreachable.

### Bounded calls

The public entry starts at depth zero. Each active helper call adds one
level, up to 64 inclusive. Returning restores the caller's depth, including
on early returns. Argument expressions run at the caller's depth. A call
at depth 65 fails with -55 in closed evaluation and traps in emitted code.
The hidden LLVM depth argument is separate from the eight source arguments.
The evaluator's overall work budget remains independent of depth. Native
execution has no equivalent total-work bound, so branching recursion can
still be expensive.

```atto
fnc sum(int n): int {
    if n eq 0 {return 0;}
    return n + sum(n-1);
}
pub fnc main(): int {return sum(63);}
```

This returns 2016. Calling sum(64) would need 65 helper frames.

### Checked integer division

In program mode, division truncates toward zero. Integer.rem(a,b) has the
sign of the dividend when nonzero. The percent operator remains invalid.
Both operations reject zero divisors. Dividing the minimum signed integer
by -1 overflows (-52), while its remainder is exactly zero. Both paths
guard this pair before executing C or LLVM signed division or remainder.
Stage 0 rejects evaluated failures before publication and traps on native
runtime failures. Catchable guest arithmetic errors remain future work.

### Boolean expressions

The program profile accepts !, && and || in descending precedence, with
comparisons tighter than &&. Both sides must be bool even if the right
operand is skipped. The evaluator and LLVM use the existing conditional
nodes to evaluate only reached operands. Statement conditionals also
accept then ... fi. Double slash starts a line comment. Comments accept well-formed UTF-8.
Malformed encodings and NUL bytes are rejected, even after the last statement.

The [canonical Boolean operators](https://github.com/atto-lang/atto-spec/blob/main/docs/CANONICAL_BOOLEAN_OPERATORS_V1.md)
bind in increasing order as `or` or `||`, `and` or `&&`, `xor` or `^^`, then
equality and comparison. Prefix `not` and `!` bind most tightly. Both XOR
spellings evaluate each side once, left first. Only `^^` also accepts two
integers and produces their 64-bit bitwise XOR. Operator words in infix
position remain available as callable names elsewhere. The pinned
`removed-double-caret` fixture still fails at the unsupported ternary
question mark, which is checked separately by byte offset.

And and Or short-circuit left to right. Xor evaluates every operand and
computes odd parity. These three names are reserved for reductions in
this subset. Supply at least two scalar booleans or one bracketed pack of
Boolean literals. Empty packs yield true for And and false for Or and Xor.
Literal packs are folded during parsing and require no runtime storage.

### Fixed-length local arrays

Declare a nonempty homogeneous literal with let or a fixed binding, for
example `let Array<int> a=[10,20];` or `val flags=[true,false];`. Inferred
elements must agree. The literal determines the length. The first element uses one binding slot. Further elements share a
budget of 384 extra cells per frame. Each array holds at most 64 elements and each invocation owns its storage. Initializers
run in source order on each visit before the new name becomes visible.

Read with `a[i]` and write with `set a[i]=value;` on a let binding.
Both paths check the signed integer index before accessing storage.
An invalid index rejects closed programs with -61 and traps at runtime.
Named reductions also accept a single stored Boolean array. Whole-array
assignment, passing arrays by value, nested arrays and resizing are outside
this bootstrap subset.

### Atto parser experiment

The Atto parser in `src/bootstrap_span.atto` accepts immutable byte input
and folds unsigned decimal, product and sum tokens in one pass. It retains
constant storage across consecutive 1 KiB windows, including when a
number crosses a window boundary. Its first syntax error is encoded as
-1 minus the byte offset, with EOF at the input length. Arithmetic still
uses checked signed integers. Native tests cover the entire 64 KiB source
envelope at both optimization levels, including a 65,535-token input.
Closed evaluation still has the driver's independent work budget.
Small inputs are also compared against the C Pratt parser, which remains
the production parser for general Atto source.

### Nominal scalar structs and AST storage

Declare structs before functions with `define struct Span as int start; int stop; end`.
Construct a typed local with `val Span s=Span{stop:8,start:0};` and read
fields with `s.start`. Each field occupies one scalar slot. The constructor
checks nominal identity, complete labels and exact field types. Expressions
execute in written order and slots follow declaration order. This stage
supports up to 64 struct types with nonempty int or bool fields. Nested
structs, field mutation and aggregate function boundaries remain unsupported.

The separate `tests/fixtures/span_parser.atto` AST regression constructs Span values and stores expression nodes in
a local 63-entry arena. Children precede parents. Once parsing has
consumed every span, evaluation reuses the span starts for results and
checks child IDs before reading them.

### Read-only byte parameters

The bootstrap profile accepts Array<byte> parameters. Callers can pass
a decimal byte literal such as [0,128,255], an empty literal, or forward
another byte parameter. Each literal element must be in 0..255. The
internal LLVM ABI passes a pointer and an i64 byte count. The caller
must keep the indicated storage readable until return. A zero count
permits no reads. Access through data.length and data[i] returns int.
Loads check the index before address computation and zero-extend the byte.
Out-of-bounds accesses produce -61 in closed evaluation and trap in
generated code. Byte views cannot be returned, stored or mutated.

### File-local modules

A module groups functions under one name. The name may contain dots, and the
body may use braces or as and end:

```atto
define module text.width as
    fnc twice(int n): int { return n * 2; }
    pub fnc wide(int n): int { return twice(n); }
end

define module text {
    pub fnc narrow(int n): int { return n; }
}

pub fnc main(): int {
    return text.width.wide(20) + text.narrow(2);
}
```

This returns 42. The rules come from sections 2 and 4 of
language/import-selectors-v1.md in atto-spec. A dotted name is one flat name,
so text does not have to exist for text.width to be valid. The closing
delimiter must match the opening one. A module may appear before or after the
functions that call it. A member without pub is visible only inside its
module. A bare call inside a module finds a sibling first and then a function
of the file. A module here contains only functions. Structs stay at file level
and before every function. Importing a module from another file remains
unavailable because the driver reads one stream.

A function that calls foo.bar.f() must not also have a parameter or local
named foo (-67). Functions that do not use the path may use that name. A name
has at most 8 components and a source at most 64 modules (-50). No part
of a name may be a reserved word (-40). Repeated
module names, the name Integer and the name of an import alias are duplicates
(-51). An unknown module, an unknown member and a private member are all -53.

### Compiler-owned libraries in Stage 0

The driver admits a small subset of the module imports described in
[the library spec](https://github.com/atto-lang/atto-spec/blob/a37ca67490aa21c9ea5ccad0811dcfed49fb30c8/language/core-alloc-std-libraries-v1.md).

```atto
import module sizes from "atto.core/size_math";
pub fnc main(): int {
    return sizes.clamp_int(99,0,42);
}
```

The build embeds the pinned Atto sources for identity, byte_bounds,
size_math, math, hash and cell. Node is required at build time. The named
math, hash and cell modules are verified byte-for-byte before their outer
module frame is removed for the existing import namespace. Core imports
select from those six sources without filesystem or package fallback. A unit is parsed once
and has a distinct function namespace. Only its public functions are
callable through the alias. The combined input and selected units must
fit the 65536-byte scanner budget. The driver accepts both return annotation
spellings, both scalar parameter orders, while/do/done and set with <-.

After --program or --sleb, --profile=core admits only core imports even
when a provider is configured. --profile=alloc requires the bounded-arena
provider and admits core and alloc imports. Without a profile flag, a
provider selects freestanding alloc, otherwise the default is core.
--profile=std selects the hosted admission boundary. The hosted profile admits
`atto.std/stream_watermarks`. The explicit
`--allocator-provider=bounded-arena` selection admits the pure lifecycle
checks in `atto.alloc/arena_lifecycle` and a bounded byte arena under
alloc or std. Import checks run even for unused units.

### Byte storage in the bootstrap profile

`--allocator-provider=bounded-arena` admits `alloc.byte_region`. The additional
`--profile=std` admits `std.buffer`. Without an explicit provider neither may
allocate. For example, under the bounded provider

```atto
import module bytes from alloc.byte_region;
pub fnc main(): int {
    val r=bytes.allocate_zeroed(8);
    r.write_byte(7,42);
    r.resize(9);
    return r.byte_at(7)+r.byte_at(8);
}
```

One owner declaration per function reserves a 4096-byte frame arena.
Recursive calls use separate frames. Every executed initialization clears
the logical range. Resizing preserves the prefix and zeros each new byte.
The arena dies on return. No allocation occurs in a read, write or loan.
The bootstrap admits inferred bindings only. `val` and `const mut` allow
interior mutation and forbid rebinding. Use `let mut` for a mutable let.
Owner replacement, escape, and a second allocation site are rejected.

The bootstrap checks pinned sources and directly lowers the operations
below. It does not yet compile general classes, dispatch interfaces or
implement typed exceptions. Closed checks report -61 for bounds, -69 for
allocation, -70 for conflicting loans and -71 for byte values. Emitted
checked calls trap on invalid runtime inputs. Nonthrowing `byte_at` and
`set_byte` return -1 and false respectively on invalid inputs.

| Binding | Supported operations |
| --- | --- |
| `bytes.allocate_zeroed(n)`, `bytes.empty()` | length, byte_len, byte_at, set_byte, read_byte, write_byte, resize |
| `buffer.ByteBuffer.allocate(n)` | length, byte_len, byte_at, set_byte, read_u8, write_u8 |
| Proposed `b.view(start,end)`, `b.view_mut(start,end)` | Same byte operations as the buffer, writes only through an exclusive writable view |

The last row exercises the proposed byte-buffer v1 half-open loans.
Common-source has no view implementations yet. A shared loan excludes
owner writes, an exclusive loan excludes all other access to the owner,
and loans end at lexical scope exit. Neither kind can escape, be copied
or be reborrowed in this subset. The program still needs both flags for
a hosted buffer. The raw region remains freestanding.

| Code | Meaning |
| --- | --- |
| -62 | Unsupported selector, legacy package form or unknown core module |
| -63 | Allocator provider unavailable |
| -64 | Hosted module requested from core |
| -65 | Hosted module unavailable in this bootstrap |
| -66 | Actor runtime requires independent admission |

The pinned inputs in tests/fixtures/bootstrap-contracts.json compare
current common-source scalar programs and core source bytes against the
driver. Four platform rejection fixtures check unavailable imports. Each
case runs with its named profile, including the explicit provider in the
alloc-to-std case. These checks do not certify actual allocator,
hosted, actor or bare-metal execution. The older core-alloc-std-v1 package
fixtures are not rewritten or credited as passing.

### Compile-only and library modes

`--compile` requires a public zero-argument integer main. It emits LLVM
without executing the program. For example, division by zero in an evaluated
expression traps when the compiled program runs. The existing `--program`,
`--sleb` and `--scalar-ir` modes still evaluate closed input and reject
that division before publication. Every mode checks all function bodies,
including untaken arms. The same profile and provider rules apply.

`--library` requires at least one public top-level function and rejects
a main. It emits only public top-level wrappers. Helpers, nested modules
and imported functions stay internal. The bootstrap ABI names each wrapper
`atto_<name>__<arguments>_<result>`. Each argument contributes one letter.
An empty argument list contributes no letters.

| Type | Letter | Native representation |
| --- | --- | --- |
| int | i | signed 64-bit integer |
| bool | b | signed 64-bit integer, exactly 0 or 1 |
| Array<byte> | s | immutable byte pointer followed by signed 64-bit length, parameters only |

For example, `scan_next(Array<byte> source, int offset): int` exports
`atto_scan_next__si_i`. A caller must supply readable storage for the entire
call. A null pointer is valid only with length zero. Noncanonical Booleans,
negative lengths, nonempty null views and invalid byte indices trap.

```sh
/tmp/atto-driver --library --profile=core < src/bootstrap_lexer.atto > /tmp/lexer.ll &&
    clang-18 -c /tmp/lexer.ll -o /tmp/lexer.o
```

### Rebuilding the scalar frontend

`bootstrap/frontend.mjs` lists the complete lexer, unit, program and
precedence sources for the external seed. It adds the byte-view scanner
for all three frontend rebuilds. Each stage compiles the same source bytes
in library mode. The linker checks the driver's expected typed imports.
Reordering two functions cannot redirect a public name to its neighbor.

The seed driver still scans program input with the C adapter. Each
rebuilt driver calls `scan_next` in Atto, so the scanner tokenizes its own
implementation during the second and third compilations. Token packets
encode `(start * 65537 + end) * 256 + kind`, with negative packets carrying
diagnostics. The driver checks the bounds before using a packet.

`bootstrap/build.sh` links each resulting driver, compares the three
frontend LLVM files byte for byte and runs the final driver on a separate
program whose native exit must be 42. Only then does it publish the driver.
The C parser, type checker and storage adapter, externally compiled Atto
emitter and native toolchain are shared. This checks a frontend fixed point.
Full compiler self-hosting still requires the [bootstrap gates](BOOTSTRAP_GATES.md).

Decimal literals use a nonpositive accumulator in Atto to admit the
minimum signed integer without ever negating its magnitude. The signed
`ashr` operator takes integer operands, associates left and binds below
addition and above comparisons. A shift outside 0 through 63 gives -68
during closed evaluation and traps before the LLVM shift at runtime.

### Scalar replay

Use `--scalar-ir` to emit a typed arithmetic transcript and
`tools/verify_scalar.c` to check it against the corresponding `--sleb`
artifact. The [wire format and limits](../contracts/atto-scalar-ir-v1.md)
define the closed expression subset and the scope of the check.
