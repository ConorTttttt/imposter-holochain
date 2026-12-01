# Install Imposter on Ubuntu

## Add a candidate to an existing Ubuntu/Tailscale server

Use Ubuntu 24.04 x86-64 with systemd, Tailscale, Git, Python 3 and at least 4 GiB free on the instance filesystem. Run these commands from an administrator’s Bash shell. They select the verified installer revision, put the candidate in `/mnt/holochain/imposter-candidate` and use separate ports from the deployment at `/mnt/holochain/imposter-server`. Allow candidate HTTPS ports 8443 and 8444 in the tailnet policy. [Release record](private-browser-alpha.md)

```bash
set -euo pipefail
umask 077
git clone https://github.com/ConorTttttt/imposter-holochain.git imposter-installer
cd imposter-installer
installer_revision=123b94521cffc8243304b590649367e7076b420a
git checkout --detach "$installer_revision"
test "$(git rev-parse HEAD)" = "$installer_revision"
installer_dir=$PWD
candidate_cli() {
  sudo /usr/bin/python3 -I "$installer_dir/deploy/imposter-server" "$@"
}

tail_ip=$(tailscale ip -4)
tail_name=$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
sudo ss -ltnp '( sport = :443 or sport = :8443 or sport = :8444 or sport = :18095 or sport = :18096 or sport = :34675 or sport = :34677 )'
```

Port 443 appears in the listing to identify the existing listener. If any of the six candidate ports are occupied, choose unused ports in the plan below and use the corresponding HTTPS ports in the tailnet policy. The installer dry run checks the instance registration and port bindings. Choose **operator-approved** native HTTPS bootstrap and relay URLs before continuing. The candidate frontend CA covers the two browser origins. The pinned native Iroh relay clients use embedded WebPKI roots, so the relay must present a full, hostname-valid chain to one of those roots. Native bootstrap HTTPS and browser HTTPS have their own trust settings. The hosted test endpoint is approved for the disposable workflow. [Native endpoint and trust requirements](private-browser-alpha.md#native-network-and-certificate-trust)

```bash
read -r -p 'Approved native bootstrap HTTPS URL: ' bootstrap_url
read -r -p 'Approved native relay HTTPS URL: ' relay_url
plan="$PWD/imposter-candidate.json"
python3 - "$tail_ip" "$tail_name" "$bootstrap_url" "$relay_url" "$plan" <<'PYTHON'
import json
import sys
from pathlib import Path

ip, name, bootstrap, relay, output = sys.argv[1:]
if not all((ip, name, bootstrap, relay)):
    raise SystemExit("Tailscale IPv4, MagicDNS name and approved native endpoints are required")
plan = json.loads(Path("deploy/config.example.json").read_text())
plan.update(name="candidate", directory="/mnt/holochain/imposter-candidate",
            mode="tailscale", bind=ip, tls="internal",
            frontend_origin=f"https://{name}:8443", gateway_origin=f"https://{name}:8444",
            bootstrap_url=bootstrap, relay_url=relay,
            revision="8dc851efeaefe6103b6aa256749bc1aa96b48730",
            ports={"gateway": 18096, "movement": 18095, "native_a": 34675, "native_b": 34677},
            voice=True, turn=None)
Path(output).write_text(json.dumps(plan, indent=2) + "\n")
PYTHON
candidate_cli install --config "$plan" --dry-run
```

Review the dry run before applying it, including any shared Ubuntu packages it needs to install. Acquire the [reviewed gateway ZIP](#gateway-artifact) as `$PWD/reviewed-gateway.zip`. Then start the candidate and export its public CA.

```bash
gateway_zip="$PWD/reviewed-gateway.zip"
printf '%s  %s\n' b083ad43c9e2c92b9c1b46dfde4533a855fb9808f4a77d6522a6bc2e4ce7ee36 "$gateway_zip" | sha256sum --check
candidate_cli install --config "$plan" --yes --gateway-archive "$gateway_zip"
candidate_cli ca --instance candidate --output "$PWD/candidate-ca.crt"
```

Trust the candidate CA on the browser device. Open the printed URL and [enrol a dedicated host Chromium profile](#2-enrol-the-genuine-host-browser) using the candidate’s verified HWC ZIP. Paste the full signed proof when prompted below. Return to the same profile and choose **Install and connect** after the installer finishes.

```bash
read -rs -p 'Paste the complete signed host proof: ' host_proof
printf '\n'
test -n "$host_proof"
printf '%s\n' "$host_proof" > "$PWD/host-proof.txt"
unset host_proof
candidate_cli install --instance candidate --host-proof-file "$PWD/host-proof.txt" --gateway-archive "$gateway_zip"
rm -- "$PWD/host-proof.txt"
candidate_cli status --instance candidate --json
candidate_cli doctor --instance candidate --json
candidate_cli invite --instance candidate
sudo sha256sum /mnt/holochain/imposter-candidate/active/package/release-manifest.json
```

Share the setup URL printed by `invite`, the CA and the extension instructions. After setup, **Open lobby** leads to `https://<tailnet-hostname>:8443/browser-demo.html` with the example frontend port. Use a separate genuine Chromium or supported Firefox Desktop profile per player. Each player approves the candidate origin in HWC and sends you the public key from the setup page. Repeat the following for each player, then have the player choose **Install and connect**.

```bash
read -r -p 'Player HWC public key: ' player_public_key
candidate_cli admit --instance candidate --agent "$player_public_key"
candidate_cli admission-status --instance candidate --agent "$player_public_key"
```

This plan enables direct voice. Grant microphone access and use two admitted profiles to verify received audio and increasing RTP statistics on the selected ICE pair. Configure dedicated TURN only for a topology that can use the reviewed TURN peer policy. Tailnet addresses fall outside that policy. [Voice checks](browser-proximity-voice.md) · [TURN configuration](server-management.md#optional-ice-and-turn)

After the demonstration, run the cold backup during a maintenance window. Keep its archive and digest in protected storage and preserve the host browser profile separately.

```bash
candidate_cli backup --instance candidate
```

If native gameplay stalls, check `candidate_cli logs --instance candidate --service native`. To revert a compatible candidate update, run `candidate_cli rollback --instance candidate`. To withdraw the first candidate, run `candidate_cli stop --instance candidate` and return players to the existing deployment.

[Management and rollback](server-management.md) · [Backup recovery](server-backup-and-recovery.md) · [Troubleshooting](server-troubleshooting.md)

## Other Ubuntu deployments

Use a dedicated Ubuntu 24.04 x86-64 server or a disposable Ubuntu candidate with systemd and at least 4 GiB free. Use a separate directory, hostname and set of backend ports for each candidate. The wizard defaults to `/mnt/holochain/imposter-server`. If that directory already contains a deployment, select a new directory such as `/mnt/holochain/imposter-candidate`.

The 4 GiB installer check applies to the instance filesystem. An already built release still needs space for its archives, persistent state and the pinned native runtime in `/nix/store`. Building on the server also needs space for the source checkouts, dependency downloads and compilation output. Check free space on the instance, Nix store and temporary filesystems if they are mounted separately. The installer floor is independent of the space needed by browser profiles on the acceptance runner.

The dry run reports the selected release input, logical CPUs, physical memory and free bytes on each of those filesystems. In the hosted Ubuntu acceptance sample, four logical CPUs and about 15.3 GiB RAM supported the source build and cached-release activation. The release build took about 106 seconds with 1.29 GiB peak process RSS. Cached-release activation took 26 seconds with 0.59 GiB peak process RSS. These figures describe the measured hosted runner, including its existing dependency cache. [Resource evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46600593186/artifacts/15464345639)

The five-profile combined gameplay and voice run measured 7.29 GiB peak aggregate browser-harness RSS, which includes shared pages in each process’s RSS. The native service cgroup peaked at about 536 MiB in the same run. For a test VM that builds the release and runs all five profiles, start with 4 vCPUs, 16 GiB RAM and a 64 GiB disk. An already built release avoids the source build’s working set. [Five-profile evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46604082032/artifacts/15466055923) · [Disposable VM procedure](server-troubleshooting.md#recreate-the-disposable-acceptance-environment)

The reboot acceptance used a KVM guest with 4 vCPUs, 10 GiB allocated RAM, a 58 GiB virtual disk and no swap. It installed an already built release and ran four browser profiles, three of which participated in the game and TURN calls. Cached activation took 49 seconds. Disk usage increased by about 3.51 GiB from before bootstrap to after activation, and the browser-harness process tree peaked at about 5.29 GiB aggregate RSS after reboot. This is a tested configuration and an observed disk delta. [KVM measurements](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46607044352/artifacts/15466677888)

You need two browser HTTPS origins and operator-approved native bootstrap and relay URLs. The installer uses its own Caddy service for the instance. Choose unoccupied HTTPS addresses and ports, and point DNS at those addresses. Its gateway, native admin and relay backend listeners use IPv4 loopback.

| Deployment | Example frontend and gateway | Configuration |
| --- | --- | --- |
| Private LAN | `https://imposter.home.arpa` and `https://gateway.home.arpa` | `"mode": "lan"`, `"bind": "192.168.1.20"`, `"tls": "internal"`. Add both names to private DNS and distribute the instance CA. |
| Tailscale | `https://imposter.tail-example.ts.net:8443` and `https://imposter.tail-example.ts.net:8444` | `"mode": "tailscale"`, `"bind": "100.101.102.103"`, `"tls": "internal"`. Use the actual MagicDNS hostname and `tailscale ip -4`. Restrict the two ports with tailnet policy and distribute the instance CA. |
| Public domain | `https://imposter.example.org` and `https://gateway.example.org` | `"mode": "public"`, `"bind": "0.0.0.0"`, `"tls": "public"`. Point both A records at this host and allow inbound TCP 443 for HTTPS and ACME TLS-ALPN. |

For trusted TLS using your own certificate, set `"tls": "files"` and provide `"certificate": "/absolute/fullchain.pem"` and `"key": "/absolute/privkey.pem"`. The certificate must cover both names and the key must be unencrypted. This also supports a Tailscale certificate for one MagicDNS name on two ports. Tailscale setup and DNS management use the operator’s existing account.

## 1. Start the installer

Run from installer commit `123b94521cffc8243304b590649367e7076b420a`. The candidate checkout steps above select and verify it.

```bash
sudo bash deploy/install.sh --dry-run
sudo bash deploy/install.sh
```

For unattended server preparation, copy the template and edit the hostnames, IP address and native endpoints for your network.

```bash
cp deploy/config.example.json /tmp/imposter-plan.json
sudo bash deploy/install.sh --config /tmp/imposter-plan.json --dry-run
sudo bash deploy/install.sh --config /tmp/imposter-plan.json --yes
```

The plan lists the reviewed Git revision and missing Ubuntu packages. The installer uses signed Ubuntu packages, the verified Node 22.22.0 archive, and the native checkout’s Nix and Cargo locks. When it installs Ubuntu Nix, it adds the signed Holochain CI binary cache listed in the reviewed acceptance workflow. On a server that already has a compatible Ubuntu Nix daemon, its administrator can configure the same reviewed cache to avoid rebuilding the toolchain. The default release source revision is `8dc851efeaefe6103b6aa256749bc1aa96b48730`. [Complete browser release pins](browser-complete-release.md)

### Gateway artifact

For a source build, obtain the pinned gateway archive before resuming with the signed identity. The versioned asset is staged in a draft release. GitHub users with draft-release access can download it with the first command. GitHub Actions readers can use the second command while the original artifact remains available. Run this on the server or copy the verified ZIP from your workstation.

```bash
gh release download browser-complete-gateway-b083ad43 -R ConorTttttt/imposter-holochain \
  --pattern reviewed-gateway-b083ad43.zip --output reviewed-gateway.zip
```

```bash
gh api repos/ConorTttttt/imposter-holochain/actions/artifacts/15311312957/zip > reviewed-gateway.zip
printf '%s  %s\n' b083ad43c9e2c92b9c1b46dfde4533a855fb9808f4a77d6522a6bc2e4ce7ee36 reviewed-gateway.zip | sha256sum --check
```

Run the SHA-256 check above whichever source you used. Supply the ZIP with `--gateway-archive /absolute/reviewed-gateway.zip`. The installer verifies the ZIP, executable, source archive and build provenance. For already verified extracted files, use `--gateway-directory /absolute/reviewed-gateway`. [Versioned draft asset](https://github.com/ConorTttttt/imposter-holochain/releases/tag/untagged-ccddc4bd30746b76e5ef) · [Original reviewed artifact](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762/artifacts/15311312957)

For a previously built **operator** release, supply the verified ZIP or tar archive, its independently recorded archive digest and its manifest digest. Set `revision` in the plan to the manifest’s reviewed source commit. The host browser profile must own the public key already bound into that package. Use `--release-url https://github.com/ConorTttttt/imposter-holochain/releases/download/TAG/ASSET.zip` for a GitHub Release asset. Set these variables from the independently reviewed release record.

```bash
sudo bash deploy/install.sh --config /tmp/imposter-plan.json --yes \
  --archive "$RELEASE_ARCHIVE" --artifact-sha256 "$ARCHIVE_SHA256" --manifest-sha256 "$MANIFEST_SHA256"
```

## 2. Enrol the genuine host browser

1. Export the public CA for internal TLS and trust it on the browser machine. On Ubuntu, install it with `sudo install -m 0644 ./imposter-internal.crt /usr/local/share/ca-certificates/imposter-internal.crt` and run `sudo update-ca-certificates`. Firefox may need an authority import in its certificate manager.
2. Open the setup URL printed by the installer in a dedicated Chromium profile. Download the matching Chromium HWC ZIP, compare its SHA-256 with the printed value, and extract it to a permanent directory.
3. At `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select that directory. Open the extension, finish its unlock or first-run setup, and approve the setup origin when prompted.
4. On the setup page, choose **Connect**, then **Copy signed host identity**. Paste the complete line into the interactive installer. For unattended or interrupted setup, save the line in a text file and run the resume command below.
5. The installer verifies the origin-bound signature and continues with the host-bound release and service setup. Return to the **same** Chromium profile and choose **Install and connect**.

```bash
sudo imposter-server ca --instance imposter --output ./imposter-internal.crt
sudo imposter-server install --instance imposter \
  --host-proof-file /absolute/host-proof.txt --gateway-archive /absolute/reviewed-gateway.zip
sudo imposter-server status --instance imposter
sudo imposter-server doctor --instance imposter
```

The CA command applies to internal TLS. The same installation can be resumed with its original plan and archive options. Use `--refresh-challenge` to replace an unconsumed challenge, then reload setup and copy a fresh proof. The HWC private identity stays in the browser profile. Keep that profile and extension path for the life of this host-bound deployment.

## 3. Invite players

```bash
sudo imposter-server invite --instance imposter
sudo imposter-server admit --instance imposter --agent "$PLAYER_PUBLIC_KEY"
sudo imposter-server admission-status --instance imposter --agent "$PLAYER_PUBLIC_KEY"
```

Each player uses their own Chromium or supported Firefox Desktop profile and approves the same game origin in HWC. The setup page displays the player’s public key. Share the invitation and internal CA as applicable. [Server management](server-management.md)
