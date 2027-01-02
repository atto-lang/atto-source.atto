# External input for the Stage 0 compiler

Build the driver once in the repository root. Use the SHA256 of an independently
qualified oreslang-llvmc executable and Clang 18. Pass CLANG to override the linker. CLANG and OPT
must be at least as new as the LLVM version that oreslang-llvmc was built with.

```sh
bash bootstrap/build.sh "$LLVM_COMPILER" "$COMPILER_SHA256" /tmp/atto-driver
node tests/source_driver.mjs /tmp/atto-driver clang-18
```

The driver reads one source from standard input and writes LLVM IR to standard
output only after consuming the entire program. To compile a separate file,
link only when the driver succeeds.

```sh
/tmp/atto-driver < tests/fixtures/return42.atto > /tmp/answer.ll &&
    clang-18 -x ir /tmp/answer.ll -o /tmp/answer &&
    /tmp/answer
echo "$?"  # 42
```

With no flags the accepted syntax is a single public, parameterless main returning an int.
Its return expression follows the [decimal subset](bootstrap-precedence.md).
The emitted OS entry returns i32. POSIX reports the low byte of signed results.

The adapter reads at most 65537 bytes to detect overflow. It rejects more than
65536 bytes before scanning. The scanner advances over the original immutable
bytes. Names and numbers leave lookahead for the next token. One-byte
punctuation consumes the current byte. Whitespace stays in the expression view
so split decimal literals cannot fuse. No filename is opened by the driver.

Input errors yield status 1, no IR and a JSON diagnostic on stderr with a
negative code and zero-based half-open byte range [start, end). EOF has
an empty range. Codes -40 and -41 indicate unexpected unit and expression
tokens. -43 and -44 indicate scanner or fragment contract failures. -45
indicates a read error. The remaining codes come from the lexer and expression
parser. The caller must discard output on any write or process failure.

Atto implements lexical decisions, keyword recognition, unit acceptance and
checked expression evaluation. The temporary C adapter owns the byte buffer,
cursor, token records, diagnostics and LLVM wrapper. It converts the verified
single-byte i64.const fragment to a constant return. The build consumes complete
frontend files from `bootstrap/frontend.mjs`. No external program is
embedded into the driver. This profile has no general type checker or AST
and cannot rebuild the compiler.

The [program and library modes](bootstrap-program.md#compile-only-and-library-modes)
use the wider typed grammar. In rebuilt drivers the Atto scanner owns token
spans and lookahead for these modes. The no-flag fragment path is unchanged.
