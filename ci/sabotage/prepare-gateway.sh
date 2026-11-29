#!/usr/bin/env bash
# Reconstruct the accepted gateway source, then apply the sabotage fixture overlay.
set -euo pipefail
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
gateway=$(realpath "$1")
upstream=cab242d32c988fe5e4e9fd06ebc82ed043541aa2
recipe=$(jq -er .gateway.recipe_commit "$repo/release/browser-alpha/pins.json")
test "$(git -C "$gateway" rev-parse HEAD)" = "$upstream"
test -z "$(git -C "$gateway" status --porcelain)"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

git -C "$repo" archive "$recipe" ci/agent3-h2hc-kit | tar -x -C "$scratch"
kit=$scratch/ci/agent3-h2hc-kit
cat "$kit"/part{00,01,02}.b64 | base64 --decode > "$scratch/security.tar.xz"
printf '%s  %s\n' afcf5c406b6b6040ac00060d31052a9eaa121c5b8540ca6a7354898b6752be62 "$scratch/security.tar.xz" | sha256sum --check
tar -xJf "$scratch/security.tar.xz" -C "$scratch"
(
  cd "$gateway"
  git config user.name 'Imposter sabotage fixture'
  git config user.email 'imposter-fixture@users.noreply.github.com'
  bash "$scratch/agent3-h2hc-patches/run_security_checks.sh" --apply-only
  python3 - <<'PY'
from pathlib import Path

def edit(path, old, new):
    target = Path(path)
    body = target.read_text()
    assert body.count(old) == 1, path
    target.write_text(body.replace(old, new))

edit('src/gateway_kitsune.rs', 'let signal_data = signal_to_b64(&ExternIO(signal.zome_call_params.clone()));',
     'let signal_data = base64::engine::general_purpose::STANDARD.encode(&signal.zome_call_params);')
edit('src/gateway_kitsune.rs', 'use bytes::Bytes;', 'use base64::Engine;\nuse bytes::Bytes;')
edit('src/routes/websocket.rs', 'state.registrations.push(key);', 'state.registrations.push(key.clone());')
PY
  python3 "$kit/apply_rust_regression_fixes.py" --repo "$gateway"
  python3 "$kit/apply_revocation_patch.py" --repo "$gateway"
  cargo fmt
  python3 "$kit/apply_private_role_relay.py" --repo "$gateway"
  python3 "$repo/ci/sabotage/apply-gateway.py" "$gateway"
  cargo fmt
  git diff --check
)
