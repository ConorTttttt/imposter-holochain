# Troubleshoot an Imposter installation

Start with the instance’s infrastructure report, systemd status and journal.

```bash
sudo imposter-server doctor --instance imposter
sudo imposter-server status --instance imposter --json
sudo imposter-server logs --instance imposter --service proxy --lines 100
sudo imposter-server logs --instance imposter --service native --lines 100
```

| Symptom | What to check |
| --- | --- |
| Ubuntu or dependency preflight fails | Use x86-64 Ubuntu 24.04 with systemd as PID 1. Check signed Ubuntu apt sources, disk space and any existing apt service policy. Add missing dependencies using the same approved Ubuntu archive. Node lives in the installation’s own toolchain directory. |
| Existing installation is detected | Resume by server name if managed. For an unmanaged release, use a new directory, unique server name and unoccupied ports. Inspect listeners with `sudo ss -lntup`. |
| HTTPS listener conflicts | Change the proposed bind address or port. Public ACME uses 443. Private candidates can use separate ports. Rerun the installer dry run. |
| Browser fails HTTPS | Confirm the origin resolves, inspect the certificate’s coverages and expiration, and trust the instance’s generated CA. For public ACME, check inbound TCP 443, DNS and the Caddy journal. |
| Browser shows a key without a valid proof | Load the exact Chromium extension and approve the origin. Reconnect and copy the signed identity after setup reloads. If the challenge expired, resume with `--refresh-challenge` and re-sign. |
| Release verification fails | Recheck all digests against the independent release record and ensure it is a complete operator package at the reviewed commit. Use the pinned gateway artifact and a genuine host-bound build. |
| HWC sees a different installed DNA | Use the exact host profile that signed the challenge. For a new DNA, use a separate browser profile and installation. Keep the earlier profile for rollback. |
| Native initialization reaches “Conductor ready” and then reports a WebSocket timeout | The pinned Holochain sandbox’s admin connection has a fixed request deadline. Review the native diagnostic and available CPU, and resume the same installation with `sudo imposter-server install --instance imposter`. The installer retains the verified release, browser binding and interrupted authority directories. |
| Native service is down after reboot | Check the filesystem is mounted, then inspect the two native authority journals and the Nix runtime paths. The service expects the original state, matching hApp checksum, bootstrap and relay settings, and saved Lair credential. |
| Iroh relay reports `UnknownIssuer` | Check the relay hostname, leaf certificate and full intermediate chain. The pinned Holochain 0.7.0 Iroh client uses embedded WebPKI trust roots for relay TLS. Installing a private CA in Ubuntu or in the browser does not add it to those roots. For a private lab CA, use a reviewed native runtime that explicitly trusts it and verifies relay certificates. Check the gateway journal separately because it runs a second native client. |
| HWC reports `Failed to instantiate WASM module` | Capture the original error in the Chromium extension’s offscreen ribosome worker or the Firefox extension’s debug console. Expand the nested `cause` to see the underlying WebAssembly exception. The page receives only the worker’s message. Compare with a minimal `get_selected_browser_lobby` call from the same profile and inspect the native and gateway journals independently. |
| A guest reports `must_get_valid_record: Record not found` | Check that the guest registered the exact host-bound DNA in the gateway. Compare the host’s exact Lobby action with the guest’s requested hash. Check the native DHT arcs and publication and retrieval of the Lobby record separately from the code index. |
| Relay is unavailable | Check that gateway and native services are active, native cells report the expected DNA, and the relay can read the instance gateway SQLite database. Inspect the relay log and retry `restart`. |
| TURN allocation fails | Check listener and relay IPs, public address mapping, UDP media range, firewall and host DNS. Run browser-selected ICE candidate and audio tests from the player networks. |

## Verify multiplayer separately

For automated Firefox checks, start GeckoDriver on loopback with `--log trace` and check its `/status` endpoint. Open a session on `about:blank` before loading HWC. Use the stock Firefox Desktop binary compatible with your driver and give the browser account its own private profile, runtime directory and cache. For a Snap installation, use a profile directory accessible to both Firefox and GeckoDriver under Snap confinement. If the trace shows a compositor crash or Marionette shutting down during startup, retry with software WebRender and no hardware acceleration in the disposable test profile. Import the instance CA into the Firefox profile before loading the verified HWC add-on. Complete the site approval in Firefox itself.

`doctor` checks release hashes, files, certificates, DNS, isolated admin listeners, expected native DNA, WebSocket upgrades, optional STUN binding and an authenticated TURN allocation. It also checks the current native and gateway service journals for Iroh relay `UnknownIssuer` errors. Verify a successful relay connection and full DHT arcs separately. Match and decoded microphone audio checks belong to the separate multiplayer acceptance procedure.

On a disposable installed candidate, enrol the genuine host and separate guest profiles with both Chromium and Firefox. Install the exact hApp and admit each guest using their public key. Exercise the full four-player scenario, restart the browsers with their profiles intact, check history, and repeat with a replacement guest. Verify direct and forced-TURN audio when TURN acceptance is in scope. Record the release manifest SHA-256 and browser results separately from infrastructure checks. The reviewed operator harness and setup instructions can be run against the instance’s public config, private operator config, release package, native ports and separately prepared browser profiles. [Complete acceptance procedure](browser-complete-release.md) · [Mixed browser harness](browser-unified-release.md)

The earlier hosted integration matrix provides regression context for the frozen release. Its ephemeral host-bound hApps belong to their fixtures. [Complete browser CI run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506)

## Recreate the disposable acceptance environment

Dispatch the Ubuntu server deployment workflow on the installer branch. Leave the operator host key and network seed blank. The GitHub-hosted Ubuntu 24.04 job enrolls a new Chromium host at the real installer bootstrap origin, builds the reviewed host-bound release, and resumes installation using the same profile. The job uses the control’s HTTPS bootstrap and relay under a narrow hostname allowance in its disposable checkout. Certificate verification remains enabled. The live deployment is independent of this job.

```bash
gh workflow run server-deployment.yml --ref feature/automated-server-deployment -f installed_multiplayer=lobby
gh run list --workflow server-deployment.yml --branch feature/automated-server-deployment --event workflow_dispatch
gh run download RUN_ID --pattern 'installed-multiplayer-stage-evidence*'
```

Choose `preflight` to stop after the minimal coordinator reads. Choose `lobby` to create the Lobby and verify that the first Chromium guest retrieves the exact action and joins. After that passes, choose `round` on a fresh runner to add Firefox, verify independent HPKE role receipts, and compare the native terminal result. The workflow runs two loopback native admin checks to verify the installed DNA, peer discovery, and full storage and target arcs. It checks Iroh relay handshakes in the installed service journals separately. The artifacts contain stage results, browser timing, resource samples and filtered Chromium worker exceptions.

After `round` passes, choose `kills` to exercise the four-player native kill, report, sabotage and ghost flows. Then choose `matrix` for the eight complete acceptance suites, each on a fresh installed server. Use `voice` for direct media and `voice-four` for forced TURN. The two media suites check decoded audio, increasing RTP counters and the selected ICE candidate types. The hosted TURN suites use a local documentation-range address so the installer’s coturn peer restrictions stay active.

The `reboot` workflow stage provisions a nested Ubuntu QEMU VM, installs the release bound to a browser profile created inside it, and powers through a real kernel reboot using the same disk. The runner keeps the disk, SSH test keys, browser profiles and exact private match record inside that job. The artifact contains only stage reports, resource measurements and the selected acceleration mode.

The verified KVM run recovered the same terminal result and identities after a new kernel boot. The same Chromium and Firefox profiles then joined a fresh Lobby and verified decoded audio and growing RTP counters over relay candidate pairs. [Reboot evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46607044352/artifacts/15466677888)

For an operating-system reboot test, provision a separate Ubuntu 24.04 x86-64 VM with a persistent disk and a disposable address. Use a QEMU/KVM host with `/dev/kvm` or an isolated cloud VM. For an initial lab allocation, use 4 vCPUs, 16 GiB RAM and a 64 GiB disk if the VM also builds the release and runs the browsers. These are starting allocations for measurement.

On a QEMU/KVM host, use a verified Ubuntu Noble cloud image as the read-only backing image. Create a new writable overlay with `qemu-img create -f qcow2 -F qcow2 -b /absolute/noble-server-cloudimg-amd64.img candidate.qcow2 64G`. Use `cloud-localds` to prepare a seed with a test-only SSH public key, then boot `candidate.qcow2` with that seed. Bind SSH forwarding to the hypervisor’s loopback address if you need it, and supply the test private key through the execution environment’s secure credential binding. Keep the overlay and browser profiles on private persistent storage for the two boots.

Install under a new instance name using the [quickstart](server-quickstart.md) and an approved bootstrap and relay with a trusted TLS chain. Enable the reviewed coturn configuration in the candidate plan before installation. On this disposable VM, set `Environment=IMPOSTER_VOICE_ICE_POLICY=relay` in the movement relay unit’s systemd drop-in and restart the service. Prepare the [mixed-browser operator configuration](browser-unified-release.md) for four persistent profiles, then run the harness inside the VM. The browser-runner account needs read access to the live gateway registration database. The terminal evidence file stays private and contains the exact Lobby action, RoleCommit, native result and participant identities.

```bash
export IMPOSTER_DISPOSABLE_UBUNTU=1
python3 ci/alpha-operator/mixed-browser-run.py operator --config operator.json \
  --round --record-terminal ./private-match.json --force-turn-media --report ./before-browser.json
sudo --preserve-env=IMPOSTER_DISPOSABLE_UBUNTU python3 deploy/test-vm-reboot.py before candidate ./private-vm.json
sudo systemctl reboot
```

After the VM returns, start the local browser drivers again and use the same configuration and profiles.

```bash
export IMPOSTER_DISPOSABLE_UBUNTU=1
sudo --preserve-env=IMPOSTER_DISPOSABLE_UBUNTU python3 deploy/test-vm-reboot.py after candidate ./private-vm.json
python3 ci/alpha-operator/mixed-browser-run.py operator --config operator.json \
  --verify-terminal ./private-match.json --force-turn-media --report ./after-browser.json
```

The reboot capture checks a fresh authenticated TURN allocation with `doctor`. The browser verification reopens the original Lobby in each participating profile and checks the exact saved native result. The profiles then join the new Lobby and verify decoded test audio, increasing RTP counters, and relay candidate pairs. Keep only anonymous results in the workflow artifacts.
