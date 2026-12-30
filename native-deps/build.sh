#!/bin/sh
# Trusted attoc-c, preapproved compiler SHA-256, checker object, new driver.
set -eu
umask 077
test "$#" -eq 4
case "$1" in /*) ;; *) exit 1;; esac
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
tmp=$(mktemp -d "$(dirname -- "$4")/.session.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
cp -- "$1" "$tmp/attoc-c"
chmod 700 "$tmp/attoc-c"
test "$(sha256sum < "$tmp/attoc-c" | cut -d' ' -f1)" = "$2"
"$tmp/attoc-c" --emit=c "$here/session.atto" > "$tmp/seed.c"
"${CC:-cc}" -std=c11 -Wall -Wextra -Werror -I"$tmp" -I"$here" -c "$here/host.c" -o "$tmp/host.o"
"${CXX:-c++}" "$tmp/host.o" "$3" -o "$tmp/driver"
# Never replace a driver from another build.
ln -T -- "$tmp/driver" "$4"
