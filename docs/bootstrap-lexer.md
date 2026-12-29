# Stage 0 byte scanner

Call seed_lex_step(start, cursor, pending, byte) on one immutable input.
Supply bytes 0..255 and -1 only at actual EOF. Initialize offsets and pending
to zero. The caller owns the buffer. The scanner needs no filesystem access.

| Return | Action |
| --- | --- |
| 0 | Skip whitespace. Advance cursor and set start to cursor. |
| 1 or 2 | Advance cursor, retain start and set pending to this kind. |
| 3 | Stop successfully at EOF. |
| >=256 | Emit [start, result / 256) using integer division. The low byte is the kind. Reset start and cursor to that end and pending to 0. |
| Negative | Abort and discard all provisional tokens. |

Replay delimiters after names and decimals. Each emission covers a nonempty
span. At most 2N+1 calls suffice for N valid bytes including the EOF decision.
A 65536-byte source is legal, the next byte fails.

Kinds 1 and 2 represent ASCII identifiers and unsigned decimal runs. Keywords
stay identifiers. Punctuation uses ASCII codes for `()*+,-:;={}`. Multi-byte
operators are not combined. Decimal conversion belongs to a later stage.
Diagnostics are -1 unsupported byte, -2 invalid state, -3 input too long
and -4 name suffix on a decimal. Comments, strings and Unicode are outside
this subset.

Run `bash tests/bootstrap_lexer.sh` on Linux with GNU sed and GCC.
It projects the integer functions into C and checks their behavior under
UBSan. It cannot establish acceptance by an Atto compiler. See the
[bootstrap gates](BOOTSTRAP_GATES.md) for the separate native requirements.
