# Back up and recover an Imposter server

Use a maintenance window. The CLI stops the gateway, native authorities, relay, Caddy and optional coturn before copying their state. It restarts the instance afterward if it was running.

```bash
sudo imposter-server backup --instance imposter
sudo imposter-server backup --instance imposter --output /mnt/secure-backups/imposter-2026-11-30.tar.gz
sudo sha256sum /mnt/secure-backups/imposter-2026-11-30.tar.gz
```

The mode-0600 archive contains the instance configuration, service definitions and credentials, gateway identity and databases, native authority state, proxy TLS data, and active and previous verified release packages and records. Treat it as a credential-bearing backup. Store it on encrypted storage and record the SHA-256 independently. Browser profiles live on player machines. Use supported browser-profile backup procedures separately and protect the host profile and its associated credentials.

## Restore on a disposable or replacement host

Use Ubuntu x86-64 and the same absolute installation path, origins, addresses and ports. Native sandbox state refers to its original path. Use an isolated network when testing so clients and authorities cannot attach to both copies. Shut down any production copy before promoting a restoration with the same authority and gateway identities.

1. Verify the backup archive and its SHA-256 against the independent record.
2. Provision a host with the original path vacant. For recovery on the same host, preserve the existing tree and proxy TLS state in separate protected locations and free the original path before restoring. The CLI refuses to overwrite either.
3. From the reviewed installer checkout, run the restore command. It reuses the pinned native toolchain and reinstalls the service definitions.

```bash
sudo ./deploy/imposter-server restore --archive /mnt/secure-backups/imposter-2026-11-30.tar.gz \
  --artifact-sha256 "$BACKUP_SHA256" --yes
sudo imposter-server doctor --instance imposter
sudo imposter-server admission-status --instance imposter --agent "$PLAYER_PUBLIC_KEY"
```

Check the active manifest hash, both native authority cells, the saved player admissions and recovery of a known completed round from the original browser profiles. If restore fails after placing verified files at the vacant path, preserve the directory and resume with `sudo ./deploy/imposter-server install --directory /mnt/holochain/imposter-server`. Review the service journal for environmental failures.

For a failed compatible update, use the preserved previous release and the cold backup for investigation. For a native DNA change, restore the matching hApp and original host profile together. Rebuilding with a new seed creates a different native network.
