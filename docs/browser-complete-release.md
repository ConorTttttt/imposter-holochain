# Complete browser gameplay and WebRTC release

This candidate is for private Ubuntu acceptance. A GitHub Actions fixture uses disposable Lair identities and a host-bound DNA. The operator uses a separate build bound to the public key in the actual candidate host profile. Record private acceptance only after the operator scenarios pass.

## Source and release verification

Use the candidate source commit recorded by the Draft PR and the hosted artifact's `acceptance-manifest.json`. All fixture reports name that revision and their own release-manifest hashes. The package verifier permits each fixture to have its own native DNA, hApp and deployment metadata and checks that the gateway, extensions, relay and frontend match across suites.

| Component | Source or artifact |
| --- | --- |
| Native base and HWC base | `0f7b17592e682a7b7d77e9346528cba69a096cdc` and `0c391226e78769d44ccb4661881ed8998b15f903`, pinned in `release/browser-alpha/pins.json` |
| Native overlays, HWC overlays, browser frontend, movement and voice relay | The candidate source commit |
| Native toolchain | Holochain and HDK 0.7.0, HDI 0.8.0, native checkout's `flake.lock` and `Cargo.lock` |
| Browser toolchain | Node 22.22.0, browser and extension npm lockfiles |
| Gateway upstream, secure recipe and materialized source tree | `cab242d32c988fe5e4e9fd06ebc82ed043541aa2`, `293563649f7fd18a6bc2e0d1426c31132bf2b8c7`, `1d51b4dcecbcbf580d1c220f1b383fa3479c41d5` |
| Gateway executable SHA-256 | `529c7514401d82d2c67e288636f3ac656e28a18d447fe2c78c8f03b218177e5f` |
| Gateway archive SHA-256 | `b083ad43c9e2c92b9c1b46dfde4533a855fb9808f4a77d6522a6bc2e4ce7ee36` |
| Gateway source archive SHA-256 | `baea55688c5d8f8e28d3efb2c9d9be34176bb0c6518855fbcb976fcd53c71999` |

The accepted gateway executable and source archive were independently checked against [artifact 15311312957](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762/artifacts/15311312957). Its recorded build revision is `30e10d7c027f770a8e6af39df4055aa58b3a1922`. The source overlay and gateway pins are checked in. A local rebuild requires the recorded Ubuntu image and Rust 1.96.1 with `rustfmt`. Compare the rebuild against the exact reviewed executable before using it. [Gateway build recipe](browser-gameplay-gateway-release.md)

From the unpacked hosted artifact, run `sha256sum --check SHA256SUMS`. Inspect `acceptance-manifest.json` for the Actions run, per-suite report and bundle digests, and shared component checksums. Check that the commit matches the reviewed PR and the artifact digest matches the Actions record. Independently check the fixture's `fixture/SHA256SUMS` from inside its directory. Its identity provenance is `EPHEMERAL_CI_ONLY`.

## Build for the operator host

Work from an exact clean candidate checkout on Ubuntu 24.04 with Git, jq, Python 3, Node 22.22.0, npm, OpenSSL and Nix with flakes. Prepare clean native and HWC checkouts at the pins above. Extract the reviewed gateway artifact into `CANDIDATE_GATEWAY_DIR`. The following commands assume the candidate parent directory exists.

Prepare private public and operator JSON from `release/browser-alpha/public.example.json` and `release/browser-alpha/operator.example.json`. Assign a dedicated frontend HTTPS origin, gateway HTTPS origin, static root, gateway identity key, SQLite session store, admin secret file and native authority root. Use unused loopback ports. This example uses 8095 for movement and voice, 8096 for the gateway, and 33675/33677 for native admin. The first native admin port is used by the relay. Use operator-approved HTTPS bootstrap and relay endpoints. Keep configuration, backend data, profiles and secrets outside the static root. Give the operator service account ownership of candidate state directories and restrict gateway and authority state to that account. Generate the 32-byte admin secret once using `openssl rand -hex 32` and save it in the configured owner-only file.

To obtain the real host key, build the Chromium extension with `bash release/browser-alpha/build-extension.sh "$HWC_CHECKOUT"` in a separate checkout at the HWC pin. Load its build into the dedicated operator Chromium host profile. Run `deploy.py check`, `render-proxy` and `bootstrap-site` with the candidate configuration and ports, omitting the release options in the example below. Install only the two rendered candidate stanzas, validate the Caddy configuration, and reload Caddy. Visit the candidate setup page in that profile, approve HWC access to the origin, and read the profile's public key before preparing the host-bound package. Use a clean pinned HWC checkout for the release build. Keep the same host profile and extension ID when switching to the verified package.

~~~bash
set -euo pipefail
rc=release/browser-alpha
candidate=/mnt/holochain/imposter-server/builds/imposter-alpha-complete-1
commit=$(git rev-parse HEAD)
: "${GAME_CHECKOUT:?pinned game checkout}" "${HWC_CHECKOUT:?pinned HWC checkout}"
: "${CANDIDATE_GATEWAY_DIR:?reviewed gateway artifact directory}"
: "${HOST_KEY:?operator profile public key}"

gateway_sha=$(jq -er .pins.sha256 "$rc/complete-gateway.json")
printf '%s  %s\n' "$gateway_sha" "$CANDIDATE_GATEWAY_DIR/h2hc-linker" | sha256sum --check
seed="g1.$HOST_KEY.$(openssl rand -hex 16)"
bash "$rc/build.sh" "$GAME_CHECKOUT" "$HWC_CHECKOUT" "$HOST_KEY" "$seed" \
  "$CANDIDATE_GATEWAY_DIR/h2hc-linker" "$candidate" "$CANDIDATE_GATEWAY_DIR/pins.json"

(cd "$candidate" && sha256sum --check SHA256SUMS)
sha256sum "$candidate/release-manifest.json"
jq '{release_commit, identity_provenance, pins, game, artifacts}' "$candidate/release-manifest.json"
~~~

Record the release manifest digest in a release record independently of the installation directory. Verify that the recorded host key matches the actual host profile. Record the DNA hash and DNA, hApp, Chromium extension and Firefox extension SHA-256 values from the verified manifest. Creating another seed produces a different DNA installation. Preserve the seed and manifest when reproducing this exact operator build.

~~~bash
: "${PUBLIC_CONFIG:?candidate public JSON}" "${OPERATOR_CONFIG:?private operator JSON}"
: "${MANIFEST_SHA256:?independently recorded release manifest digest}"
python3 "$rc/package.py" verify "$candidate" --release-commit "$commit" \
  --manifest-sha256 "$MANIFEST_SHA256"
deploy=(python3 "$rc/deploy.py" --public "$PUBLIC_CONFIG" --operator "$OPERATOR_CONFIG"
  --release "$candidate" --release-commit "$commit" --manifest-sha256 "$MANIFEST_SHA256"
  --movement-port 8095 --gateway-port 8096 --native-admin-ports 33675,33677)
"${deploy[@]}" check
"${deploy[@]}" render-proxy
"${deploy[@]}" publish
"${deploy[@]}" init-native
~~~

Run native commands in the pinned game checkout's Nix shell, with paths to the release tools resolved from the candidate source checkout. `init-native` prompts for the authority Lair passphrase and creates two separate authority identities. Run it once for each new state directory. Keep the existing unified and extended Caddy stanzas, build directories, credentials, profiles, static roots and services available during the candidate deployment.

## Run on Ubuntu

Create three separately supervised services under the dedicated candidate account. In systemd, use `Type=simple`, `UMask=0077`, and `Restart=on-failure`. Put the tested commands below in separate owner-controlled wrapper scripts for `ExecStart` with absolute paths and the candidate values from the previous section. Set a working directory containing the pinned source checkout. Start the relay after the gateway and native authority are listening. For unattended native restarts, use a systemd credential containing the Lair passphrase and configure `StandardInput=file:%d/native-lair-passphrase` for that service. The authority command reads the passphrase from stdin when it runs without a terminal.

| Service | Command |
| --- | --- |
| Gateway | `"${deploy[@]}" gateway` |
| Native authorities | `"${deploy[@]}" run-native` from the pinned Holochain 0.7.0 Nix shell |
| Movement and voice relay | See the command below |

~~~bash
node "$candidate/backend/movement-relay.mjs" \
  "$(jq -er .frontend_origin "$PUBLIC_CONFIG")" 8095 33675 \
  "$(jq -er .gateway_session_db "$OPERATOR_CONFIG")"
~~~

Caddy serves the candidate's static snapshot and proxies `/gameplay-movement` for movement, chat and voice signalling. Keep gateway administration and the native admin interfaces on loopback. After starting the services, run `"${deploy[@]}" native-status` in the Nix shell and `"${deploy[@]}" preflight`. Check that the expected DNA appears in both native authority inventories and the site reports the expected HTTPS asset hashes, gateway health, public admin denial and WSS upgrade.

### Direct ICE and optional coturn

Direct WebRTC is the default. Use `config/voice.env.example` for the relay service's private environment. Set `IMPOSTER_VOICE_STUN` to approved STUN URLs when clients need public address discovery. Use `config/coturn.conf.example` for an optional coturn instance. Run coturn with `use-auth-secret`, set the same generated secret in the private coturn configuration and `IMPOSTER_VOICE_TURN_SECRET` for the relay, and configure `IMPOSTER_VOICE_TURN` with the deployed addresses. Allow the configured listener and UDP media port range through the firewall. If coturn is behind NAT, configure its external address. TURNS requires a trusted certificate for the service name. Keep both copies of the secret outside the release and static root.

The relay issues one-hour TURN credentials after authenticated native seat admission. Use `IMPOSTER_VOICE_ICE_POLICY=relay` only for the dedicated forced-TURN check. Confirm selected relay candidates, increasing RTP packet counts and decoded waveform in both browsers, then remove the override for normal direct-first ICE. [Ubuntu coturn setup and direct and forced-relay diagnostics](browser-proximity-voice.md#ubuntu-deployment-and-nat)

## Private acceptance

Install the checked Chromium package in the host and Chromium guest profiles, and the checked Firefox add-on in the Firefox guest profile. Keep unpacked extension paths and the Firefox add-on ID stable across restarts. Use separate profiles for all four active players and create a separate replacement guest. [Chromium and Firefox profile setup](browser-unified-release.md)

At the candidate origin, record the public keys and admit the exact host and each named guest. Complete guest admission adds the typed kill and sabotage permissions to role requests and authenticated DHT/Kitsune access.

~~~bash
"${deploy[@]}" admit --role host --agent "$HOST_KEY"
for agent in "$CHROME_GUEST_A" "$CHROME_GUEST_B" "$FIREFOX_GUEST"; do
  "${deploy[@]}" admit --role guest --agent "$agent"
done
~~~

Install the candidate hApp through the setup page in each profile and confirm the installed DNA. Select four seats and use both browser engines to verify encrypted role receipts, movement and chat, an actual microphone exchange, proximity attenuation, task actions, sabotage, a timed door lockdown, vent entry and exit, a kill, ghost movement and tasks, living/ghost voice restrictions, a body report that cancels the crisis, emergency voting, native terminal result and results voice. Restart the candidate browser processes against the same profiles, then check native history and durable role receipts. Create a second native Lobby with a replacement guest and confirm that the new roster and commitment have clean role, death, movement, sabotage and voice state. Record the operator result and manifest digest privately.

## Rollback

Return players to the previously verified unified or extended origin with its existing extension profiles and installed hApp. Disable only the complete candidate Caddy stanzas and stop only the candidate gateway, relay, authorities and optional dedicated coturn service. Preserve their manifest, evidence, profile data, session DB and native state for diagnosis. The prior deployment uses its original identity and DNA.

## Limitations

The host mediates concealed impostor authorization. Movement and physical proximity are client-authoritative, and clients report vent occupancy. Native records depend on DHT convergence and fixed gameplay deadlines. Revocation has an in-flight window. Modified clients can alter local visibility and voice rules, and established direct media depends on peers honoring teardown. The host and infrastructure must be available for normal operation. Review the integration contract before changing any gateway, HWC or native overlay.
