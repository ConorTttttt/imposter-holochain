#!/usr/bin/env bash
# Build the reviewed source overlay in a disposable H2HC checkout.
set -euo pipefail

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
gateway=$(realpath "$1")
output=$(realpath -m "$2")
upstream=cab242d32c988fe5e4e9fd06ebc82ed043541aa2
source_tree=1d51b4dcecbcbf580d1c220f1b383fa3479c41d5
lock_sha=41c7be523762c47472075f0a6d0a7197bff68492a755d0427e4580b6df1f3b14
patch="$repo/ci/sabotage/gameplay-gateway.patch"

cd "$gateway"
test "$(git rev-parse HEAD)" = "$upstream"
test -z "$(git status --porcelain)"
test "$(rustc --version)" = 'rustc 1.96.1 (31fca3adb 2026-06-26)'
test "$(cargo --version)" = 'cargo 1.96.1 (356927216 2026-06-26)'
test "$(rustc -vV | sed -n 's/^host: //p')" = x86_64-unknown-linux-gnu
printf '%s  Cargo.lock\n' "$lock_sha" | sha256sum --check
git apply --index "$patch"
test "$(git write-tree)" = "$source_tree"
git diff --cached --check
cargo fmt --check

export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0
export SOURCE_DATE_EPOCH=1787933682 LC_ALL=C TZ=UTC
export CARGO_TARGET_DIR="$gateway/target"
cargo clean --target-dir "$CARGO_TARGET_DIR"
cargo build --locked --bin h2hc-linker
cargo test --locked --lib

mkdir -p "$output"
install -m 0755 target/debug/h2hc-linker "$output/h2hc-linker-linux-x86_64"
(
  cd "$output"
  sha256sum h2hc-linker-linux-x86_64 | tee SHA256SUMS
)
# The tree contains the exact patched source and unchanged Cargo.lock.
git archive --format=tar --mtime="@$SOURCE_DATE_EPOCH" --prefix=h2hc-linker/ "$source_tree" |
  gzip -n > "$output/h2hc-linker-source.tar.gz"
{
  printf 'upstream_commit=%s\nsource_tree=%s\ncargo_lock_sha256=%s\n' "$upstream" "$source_tree" "$lock_sha"
  printf 'patch_sha256=%s\n' "$(sha256sum "$patch" | cut -d ' ' -f 1)"
  printf 'gameplay_commit=%s\n' "$(git -C "$repo" rev-parse HEAD)"
  printf 'runner_image=%s\nrunner_image_version=%s\n' "${ImageOS:-local}" "${ImageVersion:-unknown}"
  printf 'source_path=%s\ncargo_home=%s\n' "$gateway" "${CARGO_HOME:-$HOME/.cargo}"
  rustc -vV
  cargo -V
  git --version
  cc --version
  ld --version
  pkg-config --version
  dpkg-query -W -f='${Package} ${Version}\n' libclang-dev libclang-18-dev libclang1-19 libc6-dev binutils gcc pkg-config 2>/dev/null || true
} > "$output/build-info.txt"
