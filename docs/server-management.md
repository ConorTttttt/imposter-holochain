# Manage an Imposter server

Run these commands with sudo. When exactly one installation is registered, the CLI can select it automatically. With multiple deployments, use `--instance NAME` or `--directory /absolute/path` after the command. Choose a separate service name, directory, HTTPS origin and available ports for each candidate.

```bash
sudo imposter-server start --instance imposter
sudo imposter-server stop --instance imposter
sudo imposter-server restart --instance imposter
sudo imposter-server status --instance imposter --json
sudo imposter-server doctor --instance imposter --json
sudo imposter-server logs --instance imposter --service native --follow
sudo imposter-server version --instance imposter
```

The independently supervised units are `imposter-NAME-proxy.service`, `imposter-NAME-gateway.service`, `imposter-NAME-native.service`, `imposter-NAME-relay.service` and, if configured, `imposter-NAME-turn.service`. The target groups them and starts at boot when `enable_at_boot` is true. The relay waits for the gateway and both native authorities with the installed DNA. Native Lair and gateway credentials are loaded by systemd from owner-only files. Service output goes to journald with per-service rate limits and system journal retention.

## Access and invitations

```bash
sudo imposter-server invite --instance imposter --agent "$PLAYER_PUBLIC_KEY"
sudo imposter-server admit --instance imposter --agent "$PLAYER_PUBLIC_KEY"
sudo imposter-server revoke --instance imposter --agent "$PLAYER_PUBLIC_KEY"
```

Invitations contain the game and extension URLs, checksums and origin-approval instructions. The administrator admits the exact HWC public key through loopback. Guest capabilities are limited to the reviewed authenticated DHT/Kitsune access and typed role, kill and sabotage requests. The host capability binds to the public key in the installed manifest. A revocation can race requests the gateway already accepted. [Integration contract](browser-complete-integration-contract.md)

## Update and rollback

Get the full reviewed commit and independently recorded digests before sourcing a candidate. A source update reuses the saved seed and goes through the reviewed build pipeline. A packaged update requires both digests.

```bash
sudo imposter-server update --instance imposter --revision "$REVIEWED_COMMIT" \
  --archive "$REVIEWED_ARCHIVE" --artifact-sha256 "$ARCHIVE_SHA256" --manifest-sha256 "$MANIFEST_SHA256"
sudo imposter-server rollback --instance imposter
```

For a Git source candidate, omit the archive and digest options. Use the same verified gateway cache or supply `--gateway-archive`. A GitHub Release asset can replace `--archive` using `--release-url`. The installer checks its digest even when the release asset can be replaced upstream.

Updates and rollback require the exact existing host binding, hApp and DNA, HWC package bytes, gateway executable, schema and source pins. This permits compatible frontend and relay changes while avoiding an implicit native or database migration. The instance’s reviewed origins, ports, Caddy configuration and credentials stay tied to both versions. A switch takes a cold backup, stops the services, atomically selects all release components, then checks the installed services. On failure the CLI restores the prior pointer and service state. If the CLI is killed during an activation, the next mutating management command recovers the prior selection before proceeding.

A different native DNA, gateway schema or HWC package needs a separately verified candidate. Expect a different hApp installation or dedicated browser profiles when changing DNA. Preserve the original profile and candidate for rollback. [Backup and recovery](server-backup-and-recovery.md)

## Build a verified archive on Ubuntu CI

The repository’s Ubuntu server deployment workflow can build a package for an operator profile that already signed the installer’s HTTPS challenge. Use the public key and seed from that installation’s protected `config/progress.json`. The build takes these two public values and the exact reviewed Git revision as inputs.

```bash
gh workflow run server-deployment.yml --ref feature/automated-server-deployment \
  -f revision="$REVIEWED_COMMIT" -f host_key="$HOST_PUBLIC_KEY" -f network_seed="$HOST_BOUND_SEED"
gh run download "$RUN_ID" --name imposter-host-bound-operator-package
```

Review the run and record the two SHA-256 values in its `release-record.json`. Resume the same installation with the resulting `imposter-operator.tar.gz`, `--artifact-sha256` and `--manifest-sha256`. Use that release origin and browser profile for subsequent host access. [Release acquisition and enrolment](server-quickstart.md)

To test the installer on an isolated GitHub runner, dispatch the same workflow with `-f disposable_install=true` and omit the operator host and seed inputs. The runner creates its own Chromium profile and signs a challenge through HWC. The temporary host-bound package stays on the runner.

## Optional ICE and TURN

Direct WebRTC is the default when `voice` is enabled. Set `stun` to a list such as `["stun:turn.example.org:3478"]` for approved address discovery. To enable dedicated TURN, set `turn` to the following and use a concrete local IPv4 address in the deployment’s `bind` field.

```json
{
  "host": "turn.example.org",
  "port": 3478,
  "min_port": 49160,
  "max_port": 49200,
  "external_ip": "203.0.113.20"
}
```

Use the actual public IPv4 for NAT, or null if the bind address is public. Allow TCP and UDP on the listener and UDP on the media range through the relevant firewall. The server uses time-limited TURN REST credentials issued through the existing authenticated voice protocol and denies relay connections to private, loopback and multicast peers. Dedicated TURN uses plain TURN over UDP or TCP with WebRTC’s media encryption. TURNS and private-address media relay require separately reviewed coturn configuration. [Voice diagnostics](browser-proximity-voice.md)

## Uninstall services

```bash
sudo imposter-server uninstall --instance imposter --yes
```

This stops and disables the instance and removes its generated systemd unit copies. The registration, directory, browser profiles, certificates and persistent game state remain available for recovery. Resume with `sudo imposter-server install --instance imposter` to reinstall the units.
