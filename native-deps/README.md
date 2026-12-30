# Hosted archive session bootstrap

This Linux x86-64 Stage 0 experiment runs an Atto-written C emitter.
The external attoc-c compiler lowers session.atto once. host.c calls its
private generated function with checked bytes and framing events. The
shared LLVM frontend checks guest source and ownership. The resulting
guest only calls the archive launcher. This does not establish self-hosting
or general native imports. Keep the driver out of tenant distributions.

From the repository root, use an approved atto-source.llvm checkout
and a trusted absolute attoc-c executable path. Obtain the expected
SHA-256 independently from your approved build record. Use a private
build directory and a new output path.

```sh
c++ -std=c++17 -Wall -Wextra -Werror -DATTO_SESSION_LIBRARY \
  -I"$LLVM/src/main/cpp" -c "$LLVM/native-deps/session-check.cpp" -o session.o
sh native-deps/build.sh "$ATTOC_C" "$EXPECTED_SHA256" "$PWD/session.o" "$PWD/driver"
export ATTO_SESSION_ATTO="$PWD"
```

Run atto-platform-conformance/native-session-v1/check.mjs per its README.
The generated C entry is compiled with GCC. Record the bootstrap compiler,
checker, source and generated C hashes with the results. The bootstrap
depends on the attoc-c 0.1.0 static function naming convention and minimal
output ABI. Review generated code when updating the compiler pin.
