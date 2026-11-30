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
| Relay is unavailable | Check that gateway and native services are active, native cells report the expected DNA, and the relay can read the instance gateway SQLite database. Inspect the relay log and retry `restart`. |
| TURN allocation fails | Check listener and relay IPs, public address mapping, UDP media range, firewall and host DNS. Run browser-selected ICE candidate and audio tests from the player networks. |

## Verify multiplayer separately

For automated Firefox checks, start GeckoDriver on loopback with `--log trace` and check its `/status` endpoint. Open a session on `about:blank` before loading HWC. Use the stock Firefox Desktop binary compatible with your driver and give the browser account its own private profile, runtime directory and cache. For a Snap installation, use a profile directory accessible to both Firefox and GeckoDriver under Snap confinement. If the trace shows a compositor crash or Marionette shutting down during startup, retry with software WebRender and no hardware acceleration in the disposable test profile. Import the instance CA into the Firefox profile before loading the verified HWC add-on. Complete the site approval in Firefox itself.

`doctor` checks release hashes, files, certificates, DNS, isolated admin listeners, expected native DNA, WebSocket upgrades, optional STUN binding and an authenticated TURN allocation. Match and decoded microphone audio checks belong to the separate multiplayer acceptance procedure.

On a disposable installed candidate, enrol the genuine host and separate guest profiles with both Chromium and Firefox. Install the exact hApp and admit each guest using their public key. Exercise the full four-player scenario, restart the browsers with their profiles intact, check history, and repeat with a replacement guest. Verify direct and forced-TURN audio when TURN acceptance is in scope. Record the release manifest SHA-256 and browser results separately from infrastructure checks. The reviewed operator harness and setup instructions can be run against the instance’s public config, private operator config, release package, native ports and separately prepared browser profiles. [Complete acceptance procedure](browser-complete-release.md) · [Mixed browser harness](browser-unified-release.md)

The earlier hosted integration matrix provides regression context for the frozen release. Its ephemeral host-bound hApps belong to their fixtures. [Complete browser CI run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506)
