# Extended browser candidate on Ubuntu

The frozen baseline remains available at `94b0f7930344dbaab4da8deeb23c1088ba41829b` with the original role-only gateway. For private baseline acceptance, check out that exact commit in a dedicated worktree and follow its [operator guide](https://github.com/ConorTttttt/imposter-holochain/blob/94b0f7930344dbaab4da8deeb23c1088ba41829b/docs/browser-unified-release.md). Use `/mnt/holochain/imposter-server/builds/imposter-alpha-unified-1` and obtain the public host identity in the private candidate profile. Use the private seed and save the resulting manifest digest and both acceptance reports. Hosted fixture packages use ephemeral identities.

## Gateway and build

The extended candidate uses H2HC upstream `cab242d32c988fe5e4e9fd06ebc82ed043541aa2`, secure recipe `293563649f7fd18a6bc2e0d1426c31132bf2b8c7` and the reviewed sabotage overlay from the game repository. The build uses Ubuntu 24.04, Rust 1.96.1, `rustfmt`, `libclang-dev`, `pkg-config`, `build-essential` and Cargo's locked dependencies. From the accepted extended commit, rebuild from a clean upstream checkout with:

```bash
bash ci/sabotage/build-gateway.sh "$H2HC_CHECKOUT" "$CANDIDATE_GATEWAY_DIR"
```

Use the same-revision `browser-extended-candidate-gateway` CI artifact as the binary reference. Record its Git source tree, overlay digest and executable SHA-256 independently. Match the rebuilt tree and binary to that reference before deploying. Build a host-bound release with the exact verified executable and its metadata as explicit inputs.

```bash
set -euo pipefail
rc=release/browser-alpha
commit=$(git rev-parse HEAD)
candidate=/mnt/holochain/imposter-server/builds/imposter-alpha-extended-1
: "${HOST_KEY:?actual private profile public key}" "${GAME_CHECKOUT:?pinned native source}"
: "${HWC_CHECKOUT:?pinned HWC source}" "${CANDIDATE_GATEWAY_DIR:?verified candidate gateway directory}"
seed="g1.$HOST_KEY.$(openssl rand -hex 16)"
bash "$rc/build.sh" "$GAME_CHECKOUT" "$HWC_CHECKOUT" "$HOST_KEY" "$seed" \
  "$CANDIDATE_GATEWAY_DIR/h2hc-linker" "$candidate" "$CANDIDATE_GATEWAY_DIR/pins.json"
(cd "$candidate" && sha256sum --check SHA256SUMS)
sha256sum "$candidate/release-manifest.json"
jq '{release_commit, game, artifacts, gateway: .pins.candidate_gateway}' "$candidate/release-manifest.json"
```

Set `MANIFEST_SHA256` from the independently recorded digest, then run `package.py verify` with `--release-commit` and `--manifest-sha256`. Check the private manifest's DNA and hApp hashes separately from the hosted ones.

## Private services and acceptance

Use distinct frontend and gateway HTTPS origins, browser profiles, gateway identity and session DB, private configuration, static root and authority directory. Follow the baseline guide for profiles and installation, and run extended services on unused loopback ports. This example assumes 8093–8094 and 33665/33667 are available.

```bash
deploy=(python3 "$rc/deploy.py" --public "$PUBLIC_CONFIG" --operator "$OPERATOR_CONFIG"
  --release "$candidate" --release-commit "$commit" --manifest-sha256 "$MANIFEST_SHA256"
  --movement-port 8093 --gateway-port 8094 --native-admin-ports 33665,33667)
"${deploy[@]}" check
"${deploy[@]}" render-proxy
"${deploy[@]}" publish
"${deploy[@]}" init-native
```

Install the two candidate stanzas alongside the existing Caddy configuration and validate it before reloading. Supervise `"${deploy[@]}" gateway` and `"${deploy[@]}" run-native` separately. Start the candidate movement relay with its frontend origin, port 8093, native admin port 33665 and its gateway session DB. Run `native-status` and `preflight` before using the new profiles.

Admit the DNA-bound host and three named guest keys with the deployment command. Host admission includes `game_role_deliver`. Guest admission adds only `game_sabotage_request` to the encrypted role-request capabilities and existing DHT/Kitsune capabilities. The gateway routes only the bounded, signed ciphertext to a registered host session. It does not grant arbitrary remote calls or signals. HWC and native checks still decide authorization.

Use the private operator preflight and two-round commands from the unified guide. Run the sabotage acceptance scenarios in a separate disposable fixture with all three matrix jobs green at the same revision. For four-seat play, select **4** in the host's Players field before creating the round, seat all three guests, and verify three crew receipts and one impostor receipt on the same committed roster.

## Rollback

Return players to the frozen baseline origin, its original browser profiles and installed hApp. Remove or disable only the extended proxy stanzas and stop only the extended gateway, movement relay and authorities. Retain their data directories and release manifest for diagnosis. The isolated baseline gateway and authorities remain available for baseline operation.
