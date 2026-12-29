# Stage 0 decimal expressions

Start with state 0. Pass each byte once to `seed_prec_feed(state, cursor, b)`
with consecutive zero-based byte offsets. The caller owns the immutable
buffer and enforces cursor continuity. At EOF call `seed_prec_finish(state)`.
Treat state as opaque. A negative result aborts the stream and remains
negative. Only a successful finish returns a packed i64.const fragment.

The grammar accepts decimal operands (values 0 through 9999, leading zeros
allowed), multiplication, addition and subtraction. Spaces, tabs, CR and LF
can separate tokens. A space inside a number ends the token. Multiplication
binds more tightly than addition and subtraction. Equal precedence groups
left to right. Unary signs, parentheses and division are outside this subset.

For example, `12 + 3 * 4` produces 24. The parser holds a running sum and
a signed product so it can defer addition until a term is complete. Each
product and each committed sum must fit -16383 through 16383. Overflow
rejects immediately even if later operations could bring the value back
into range. The final one-byte signed LEB128 payload must fit -64 through 63.

| Code | Meaning |
| --- | --- |
| -5 / -6 | Final payload too small / large |
| -20 | Invalid state encoding or negative cursor |
| -21 | Input exceeds 65536 bytes |
| -22 | Invalid byte or explicit EOF passed as data |
| -24 | Empty or incomplete expression |
| -30 | Unexpected token or split decimal |
| -31 | Decimal exceeds 9999 |
| -32 | Product or sum exceeds the intermediate range |

The original single-digit seed API stays separate. Run
`bash tests/bootstrap_lexer.sh` for the host projection. For native execution,
run `node tests/bootstrap_lexer_native.mjs /path/to/oreslang-llvmc clang-15 SHA256`
with the independently verified compiler digest in place of SHA256. The test
harness generates calls from byte inputs. A general source-file reader,
AST and standalone compiler are still required for Stage 1.
