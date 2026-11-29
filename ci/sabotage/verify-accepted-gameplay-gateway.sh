#!/usr/bin/env bash
# Verify the retained GitHub Actions artifact before packaging or execution.
set -euo pipefail

repo=$(cd "$(dirname "$0")/../.." && pwd)
pins="$repo/release/browser-alpha/gameplay-gateway-pins.json"
patch="$repo/ci/sabotage/gameplay-gateway.patch"
artifact=$(realpath "$1")

check_hash() {
  printf '%s  %s\n' "$1" "$2" | sha256sum --check
}

check_hash "$(jq -er .overlay_sha256 "$pins")" "$patch"
check_hash "$(jq -er .sha256 "$pins")" "$artifact/h2hc-linker-linux-x86_64"
check_hash baea55688c5d8f8e28d3efb2c9d9be34176bb0c6518855fbcb976fcd53c71999 "$artifact/h2hc-linker-source.tar.gz"
lock_sha=$(tar -xOzf "$artifact/h2hc-linker-source.tar.gz" h2hc-linker/Cargo.lock | sha256sum)
test "${lock_sha%% *}" = 41c7be523762c47472075f0a6d0a7197bff68492a755d0427e4580b6df1f3b14
grep -Fxq "upstream_commit=$(jq -er .upstream_commit "$pins")" "$artifact/build-info.txt"
grep -Fxq "source_tree=$(jq -er .source_tree "$pins")" "$artifact/build-info.txt"
