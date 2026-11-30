# Hardened browser gameplay gateway release dependency

The candidate is a separate H2HC executable for authenticated browser gameplay fixtures. Its protocol preserves encrypted role requests and deliveries and adds two explicit guest-to-host envelope types. The complete release uses the installed HWC and native executors for both gameplay operations. The frozen operator release uses the role-only gateway in `release/browser-alpha/pins.json` as the rollback dependency.

## Source and build identity

| Item | Pin |
| --- | --- |
| Authoritative repository | [Holo-Host/h2hc-linker](https://github.com/Holo-Host/h2hc-linker) |
| Upstream commit | `cab242d32c988fe5e4e9fd06ebc82ed043541aa2` |
| Materialized H2HC source tree | `1d51b4dcecbcbf580d1c220f1b383fa3479c41d5` |
| Source patch SHA-256 | `2b8f95aec48f9affbeddc8ed12954051a6de446394c2a7ea2821f2767b9dcf11` |
| Cargo.lock SHA-256 | `41c7be523762c47472075f0a6d0a7197bff68492a755d0427e4580b6df1f3b14` |
| Target and Rust | `x86_64-unknown-linux-gnu`, Rust and Cargo 1.96.1 with rustfmt |
| Game and extension | Holochain and HDK 0.7.0, HDI 0.8.0, game `0f7b17592e682a7b7d77e9346528cba69a096cdc`, HWC `0c391226e78769d44ccb4661881ed8998b15f903` plus the repository overlays, Node `22.22.0` for hosted browser acceptance |
| Ubuntu executable SHA-256 | `529c7514401d82d2c67e288636f3ac656e28a18d447fe2c78c8f03b218177e5f` |
| Candidate artifact | [`browser-gameplay-gateway-candidate`, artifact 15302990375](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46242311940/artifacts/15302990375) |
| Candidate archive SHA-256 | `de82b7217ce0ff48338ecb1935bce24a801c7f748bc5091fae300968faece362` |
| Source archive SHA-256 | `baea55688c5d8f8e28d3efb2c9d9be34176bb0c6518855fbcb976fcd53c71999` |

The checked-in [source diff](../ci/sabotage/gameplay-gateway.patch) applies directly to the authoritative commit. It includes the accepted security, revocation and role relay recipe at `293563649f7fd18a6bc2e0d1426c31132bf2b8c7` and the sabotage overlay, with explicit kill routing, per-identity gameplay rate limits, and focused tests. The original `prepare-gateway.sh` and `apply-gateway.py` reproduce the historical fixture source. The release candidate build uses the static source diff and verifies the resulting Git tree. Upstream is read-only for the current account. The patch and source archive provide the exact source for an upstream proposal by someone with a writable fork.

The successful historical fixture built executable SHA-256 `50a4ca099cce03043126fb1eb64996080c7f9e8509f8cb24a5df8f09a3d5c689`. Its run produced acceptance evidence artifact `15285266186` and fixture artifact `15285036709`. The gateway executable was built in the job and had no standalone artifact. [Accepted run 46197867304](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46197867304)

## Rebuild and verify

Run on x86-64 Linux with Git supporting `git archive --mtime`, Rust 1.96.1, Cargo, rustfmt, a C/C++ toolchain, pkg-config and libclang. Hosted evidence uses the Ubuntu 24.04 runner with `libclang-dev`, `pkg-config` and `build-essential`. Rust dependencies and their checksums are locked by Cargo. The script records compiler, linker, system package versions, build paths and runner image with each executable. The hosted image label and apt repositories can change. For byte comparison reproduce the recorded versions, absolute source and Cargo registry paths, and build on the same host architecture. Cross-image byte equality needs independent verification.

```bash
git clone https://github.com/Holo-Host/h2hc-linker.git /tmp/h2hc-gameplay-source
git -C /tmp/h2hc-gameplay-source checkout --detach cab242d32c988fe5e4e9fd06ebc82ed043541aa2
rustup toolchain install 1.96.1 --profile minimal --component rustfmt
RUSTUP_TOOLCHAIN=1.96.1 bash ci/sabotage/build-gameplay-gateway.sh \
  /tmp/h2hc-gameplay-source /tmp/h2hc-gameplay-candidate
(cd /tmp/h2hc-gameplay-candidate && sha256sum --check SHA256SUMS)
```

The script stages the source patch in the disposable checkout, verifies the tree and lockfile, clears prior build outputs, runs locked gateway tests, then emits `h2hc-linker-linux-x86_64`, `SHA256SUMS`, `h2hc-linker-source.tar.gz` and `build-info.txt`. Use the artifact ID and run commit together with the executable checksum. GitHub's archive digest verifies a different byte stream from the executable digest.

Independent Ubuntu jobs in runs `46242311940` and `46242116603` produced the same executable hash. The published artifact was independently downloaded and checked against both the archive and executable digests. Its Ubuntu 24.04 runner image was `20261122.23.1`, with GCC `13.3.0-6ubuntu2~24.04.1`, GNU binutils `2.42-4ubuntu2.10`, libclang `1:18.1.3-1ubuntu1`, glibc development files `2.39-0ubuntu8.12`, pkg-config `1.8.1-2build1` and Git `2.56.1`.

Two clean Debian 13 builds also matched byte for byte. Their executable SHA-256 was `9416c0b416661d2891df5d4ae4a4c65af286b195e263fe07c5985e043adc4229` with GCC `14.2.0-19`, GNU binutils `2.44-3`, libclang `19.1.7-3+b1` and glibc `2.41-12+deb13u4`. Their source archive matched the Ubuntu archive. [Sabotage run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46242311940) · [Combined build](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46242116603/job/141281043435)

## Admission and compatibility

Bind the gateway privately and expose its WebSocket through the candidate HTTPS origin. Keep the administrator endpoint on loopback. Use SQLite for admission and sessions and protect the gateway identity key and admin secret. Set `H2HC_LINKER_ALLOW_INSECURE_DEV=false` and `H2HC_LINKER_LOCAL_AUTHORITY_FALLBACK=false`. Use the fixture or candidate's configured Kitsune bootstrap and relay. The browser uses its installed Lair key in the authenticated challenge and registers that exact agent and DNA before using the restricted relay.

| Principal | Capabilities |
| --- | --- |
| Exact hApp host | `dht_read`, `dht_write`, `k2`, `game_role_deliver` |
| Guest in the complete candidate | `dht_read`, `dht_write`, `k2`, `game_role_request`, `game_sabotage_request`, `game_kill_request` |

Both gameplay routes require the recipient's `game_role_deliver` capability, with a current socket registration for the same DNA. This is admission for transport. The host and its authority come from the selected native Lobby and RoleCommit. Keep the baseline database separate because the baseline binary does not understand the new capability values. The same envelope version retains role operation bytes 1 and 2. The baseline gateway can continue serving compatible role clients. Guest sabotage requires the new gateway and matching HWC and native code. [Gameplay contract and wire spec](browser-sabotage-contract.md)

## Retained operator materials

The original ZIP remains artifact `15302990375`. Its executable and source archive are byte-identical to those in artifact `15311312957`, which the complete integration workflow consumes. The two ZIPs have different archive digests and record different build commits. The original ZIP and its extracted executable, source archive and build inventory were retained with the reviewed patch, extracted `Cargo.lock`, packaging pins and an aggregate checksum file. The applied patch staged against the authoritative commit produced tree `1d51b4dcecbcbf580d1c220f1b383fa3479c41d5`. A recursive comparison matched the extracted archive to that checkout. [Original build artifact](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46242311940/artifacts/15302990375) · [Combined build artifact](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762/artifacts/15311312957)

This branch's `release/browser-alpha/gameplay-gateway-pins.json` uses the release packager's candidate schema. The complete integration records the same values in `release/browser-alpha/complete-gateway.json`. With the original artifact extracted, verify it before invoking the packager. Use the complete integration revision for the native and extension build.

```bash
bash ci/sabotage/verify-accepted-gameplay-gateway.sh "$GATEWAY_ARTIFACT"
(cd "$GATEWAY_ARTIFACT" && sha256sum --check SHA256SUMS)
```

The build inventory records the runner image, compiler, linker, package versions and build paths. The retained upstream-compatible patch uses the upstream lockfile. To propose it upstream, an authorized maintainer can clone the upstream repository, check out the reviewed commit, and materialize and test the patch in a disposable checkout. The following uses the release build to apply the patch and verify the tree before creating a commit in the checkout.

```bash
RUSTUP_TOOLCHAIN=1.96.1 bash ci/sabotage/build-gameplay-gateway.sh "$UPSTREAM_CHECKOUT" "$BUILD_OUTPUT"
git -C "$UPSTREAM_CHECKOUT" switch -c imposter/restricted-gameplay-relay
git -C "$UPSTREAM_CHECKOUT" diff --cached --check
git -C "$UPSTREAM_CHECKOUT" commit -m 'Add restricted authenticated gameplay relay'
git -C "$UPSTREAM_CHECKOUT" remote add fork "git@github.com:$FORK_OWNER/h2hc-linker.git"
git -C "$UPSTREAM_CHECKOUT" push -u fork imposter/restricted-gameplay-relay
```

Open an upstream PR from that fork branch against the maintained upstream branch. Include the test results, reviewed tree and revocation boundary. GitHub reports read access for `Holo-Host/h2hc-linker`, and the authenticated account has no listed fork. The private release can consume the reviewed artifact while an upstream proposal is pending.

## Verification and migration

| Run | Result |
| --- | --- |
| Gateway tests | 199 library and 10 integration tests passed locally. Hosted builds ran the 199 library tests. Checks include authentication, capability routing, same-operation signatures, operation substitution, rate limits, revocation and socket replacement. |
| HWC and native regressions | 46 role, wire and storage tests and 36 native tests passed on the sabotage candidate. The combined development checkout passed 47 HWC tests, including kill recovery, and 37 native tests. Both combined zomes passed the WASM target check. The combined UI passed 69 tests and TypeScript checking. |
| Hardened sabotage `89df73baa3043942277a30cc8a4aa6f89f69331b` | Hosted mixed-browser acceptance passed with the executable above, including all physical console repairs and the separate installed-extension denial assertions. [Run 46242311940](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46242311940) |
| Extended baseline `9afe05959cf4a735e5da7c64e0337da4bc422405` | Unified, sabotage and four-player suites passed on Agent 1's integrated revision with its sabotage gateway. [Run 46241487714](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46241487714) |
| First combined hardening run `20423353f30cd6733fa23353042596b29e09d2ac` | Gateway, native checks and installed HWC authentication passed. Browser startup timed out after authentication because the merge had omitted the kill controls required by the map. A follow-up validation revision restores them and incorporates Agent 2's host-serialized reports. [Run 46242116603](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46242116603) |
| Combined validation `22b9f0cd6ead0a2a6bbfef34051f3854d31e009c` | The exact candidate executable passed the combined unified, physical sabotage and four-player suites. A verified guest impostor killed through the installed UI and all three players observed the native death and the same parity result. The four-player kill scenario stopped during setup for a kill during a crisis, leaving body-report and ghost acceptance open on this revision. [Run 46262725113](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46262725113) |
| Combined validation `30e10d7c027f770a8e6af39df4055aa58b3a1922` | All four hosted suites passed with the same executable checksum. The unified suite verified native recipient enrollment, encrypted role delivery, Chromium and Firefox restart, Firefox reauthentication and round-specific role pinning. Sabotage passed all physical console and native authorization scenarios. The kill suite verified native guest kills, death during Navigation Drift, ghost movement and tasks, rejection of a dead player's repair, live body-report cancellation, one shared native result and revoked-session denial. [Run 46264168762](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762) · [Kill evidence artifact 15310874775](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762/artifacts/15310874775) |

The green combined revision is on `validation/browser-gameplay-gateway`, based on Agent 1's integrated revision and carrying Agent 2's native death and host-serialized report code. The unified, sabotage, four-player and kill jobs use the same candidate executable. For a subsequent release revision, run the same matrix against that exact revision and retain its gateway checksum and fixture reports. PR #14 remains a draft for review. [Sabotage PR #14](https://github.com/ConorTttttt/imposter-holochain/pull/14) · [Kills PR #15](https://github.com/ConorTttttt/imposter-holochain/pull/15) · [Integration PR #16](https://github.com/ConorTttttt/imposter-holochain/pull/16)

## Complete integration acceptance

All eight installed-browser suites and the release-evidence job passed on Agent 1's reconciled integration revision `8dc851efeaefe6103b6aa256749bc1aa96b48730` with the pinned executable. The standalone sabotage job exercised all six mechanics, verified native expiry and both former failure stages, and published anonymous stage evidence. The combined job passed native lockdown, a physical kill, exact body consumption and crisis cancellation, a fresh Lobby with a replacement guest, and live mixed-browser audio. The preceding integration revision `d3b769d6635440ad3e10dbc0ee5b2b888da32c12` passed the same complete matrix. The independent validation revision `c5a96e001e1fbe0bcc6a63f27065921727dae46f` passed all four gameplay suites using the original artifact. [Final run 46326383506](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506) · [Sabotage job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/job/141546109154) · [Combined job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/job/141546109099) · [Packaged release evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/artifacts/15336628212) · [Independent run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46324877512)

A disposable loopback smoke test started the accepted executable with a new gateway identity and SQLite store. The deployment helper admitted a host and a guest, the gateway returned both gameplay capabilities for the guest, unauthenticated administration was denied, and the guest was removed on revoke. The operator acceptance checklist applies to the separate host-bound installation.

## Complete candidate admission and rollback

Use the complete release runbook to build the hApp against the candidate host profile's public key, record the release manifest SHA-256 independently, and verify the exact native DNA, hApp, both extensions and gateway. Set up a separate candidate HTTPS origin, loopback gateway port, movement and voice relay port, native authority state and browser profiles. Point `gateway_identity_file` and `gateway_session_db` at new owner-only paths. Use a separate admin secret and keep `/admin/agents` on loopback. Candidate services and the frozen operator gateway run independently. Retain role-only gateway artifact `14428255589` and the frozen baseline manifest. [Complete Ubuntu runbook](https://github.com/ConorTttttt/imposter-holochain/blob/integration/browser-complete-gameplay/docs/browser-complete-release.md)

With the complete release manifest and its recorded checksum in the deployment command, use `deploy.py admit --role host --agent "$HOST_KEY"` and `deploy.py admit --role guest --agent "$GUEST_KEY"`. The complete candidate grants each named guest both `game_sabotage_request` and `game_kill_request`. The host uses `game_role_deliver` and the host-bound native executor. Have each admitted browser authenticate and register the exact installed DNA after admission. Confirm the installed host and two guest browsers observe a shared native round. Record external operator acceptance separately.

For rollback, direct testers back to the role-only frontend, its original HWC profiles and its host-bound hApp. Stop the candidate services and disable only the candidate proxy stanzas. Preserve candidate manifests, release files and private state for diagnosis. Do not load the complete candidate's SQLite state or native round into the role-only service.
