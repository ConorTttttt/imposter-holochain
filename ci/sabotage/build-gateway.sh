#!/usr/bin/env bash
set -euo pipefail
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
gateway=$(realpath "$1")
output=$(realpath -m "$2")
test ! -e "$output"
rust=1.96.1
upstream=$(git -C "$gateway" rev-parse HEAD)
recipe=$(jq -er .gateway.recipe_commit "$repo/release/browser-alpha/pins.json")
RUSTUP_TOOLCHAIN="$rust" bash "$repo/ci/sabotage/build-gameplay-gateway.sh" "$gateway" "$output"
tree=$(git -C "$gateway" write-tree)
overlay=$(sha256sum "$repo/ci/sabotage/gameplay-gateway.patch" | cut -d' ' -f1)
sha=$(cut -d' ' -f1 "$output/SHA256SUMS")
mv "$output/h2hc-linker-linux-x86_64" "$output/h2hc-linker"
printf '%s  h2hc-linker\n' "$sha" > "$output/SHA256SUMS"
jq -n --arg upstream "$upstream" --arg recipe "$recipe" --arg overlay "$overlay" \
  --arg tree "$tree" --arg rust "$rust" --arg sha "$sha" \
  '{upstream_commit:$upstream, recipe_commit:$recipe, overlay_sha256:$overlay,
    source_tree:$tree, rust_version:$rust, sha256:$sha}' > "$output/pins.json"
cat "$output/pins.json"
