# Install Imposter on Ubuntu

Use a dedicated Ubuntu 24.04 x86-64 server or a disposable Ubuntu candidate with systemd and at least 4 GiB free. Use a separate directory, hostname and set of backend ports for each candidate. The wizard defaults to `/mnt/holochain/imposter-server`. If that directory already contains a deployment, select a new directory such as `/mnt/holochain/imposter-candidate`.

You need two browser HTTPS origins and operator-approved native bootstrap and relay URLs. The installer uses its own Caddy service for the instance. Choose unoccupied HTTPS addresses and ports, and point DNS at those addresses. Its gateway, native admin and relay backend listeners use IPv4 loopback.

| Deployment | Example frontend and gateway | Configuration |
| --- | --- | --- |
| Private LAN | `https://imposter.home.arpa` and `https://gateway.home.arpa` | `"mode": "lan"`, `"bind": "192.168.1.20"`, `"tls": "internal"`. Add both names to private DNS and distribute the instance CA. |
| Tailscale | `https://imposter.tail-example.ts.net:8443` and `https://imposter.tail-example.ts.net:8444` | `"mode": "tailscale"`, `"bind": "100.101.102.103"`, `"tls": "internal"`. Use the actual MagicDNS hostname and `tailscale ip -4`. Restrict the two ports with tailnet policy and distribute the instance CA. |
| Public domain | `https://imposter.example.org` and `https://gateway.example.org` | `"mode": "public"`, `"bind": "0.0.0.0"`, `"tls": "public"`. Point both A records at this host and allow inbound TCP 443 for HTTPS and ACME TLS-ALPN. |

For trusted TLS using your own certificate, set `"tls": "files"` and provide `"certificate": "/absolute/fullchain.pem"` and `"key": "/absolute/privkey.pem"`. The certificate must cover both names and the key must be unencrypted. This also supports a Tailscale certificate for one MagicDNS name on two ports. Tailscale setup and DNS management use the operator’s existing account.

## 1. Start the installer

Run from the reviewed installer checkout.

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

For a source build, obtain the pinned gateway Actions archive before resuming with the signed identity. On a workstation with GitHub Actions read access, run the following and copy the ZIP to the server. The installer verifies its pinned digest, source archive, provenance and executable before use.

```bash
gh api repos/ConorTttttt/imposter-holochain/actions/artifacts/15311312957/zip > reviewed-gateway.zip
sha256sum reviewed-gateway.zip
```

Expected archive SHA-256 is `b083ad43c9e2c92b9c1b46dfde4533a855fb9808f4a77d6522a6bc2e4ce7ee36`. Supply it with `--gateway-archive /absolute/reviewed-gateway.zip`. If you have the reviewed unpacked files, use `--gateway-directory /absolute/reviewed-gateway`. The installer can also use an already authenticated `gh` on the server. Preserve a copy of the artifact because Actions artifacts can expire. [Reviewed gateway artifact](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762/artifacts/15311312957)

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
