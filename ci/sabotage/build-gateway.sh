#!/usr/bin/env bash
set -euo pipefail
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
gateway=$(realpath "$1")
output=$(realpath -m "$2")
test ! -e "$output"
rust=1.96.1
export RUSTUP_TOOLCHAIN=$rust
test "$(rustc "+$rust" --version | cut -d' ' -f2)" = "$rust"
upstream=$(git -C "$gateway" rev-parse HEAD)
recipe=$(jq -er .gateway.recipe_commit "$repo/release/browser-alpha/pins.json")
bash "$repo/ci/sabotage/prepare-gateway.sh" "$gateway"
git -C "$gateway" add -A
tree=$(git -C "$gateway" write-tree)
overlay=$(sha256sum "$repo/ci/sabotage/apply-gateway.py" | cut -d' ' -f1)
(
  cd "$gateway"
  export CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0
  export RUSTFLAGS="--remap-path-prefix=$gateway=/h2hc-linker"
  cargo "+$rust" build --locked --bin h2hc-linker
)
mkdir "$output"
install -m 0755 "$gateway/target/debug/h2hc-linker" "$output/h2hc-linker"
sha=$(sha256sum "$output/h2hc-linker" | cut -d' ' -f1)
jq -n --arg upstream "$upstream" --arg recipe "$recipe" --arg overlay "$overlay" \
  --arg tree "$tree" --arg rust "$rust" --arg sha "$sha" \
  '{upstream_commit:$upstream, recipe_commit:$recipe, overlay_sha256:$overlay,
    source_tree:$tree, rust_version:$rust, sha256:$sha}' > "$output/pins.json"
cat "$output/pins.json"
