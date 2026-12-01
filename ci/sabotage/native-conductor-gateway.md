# Native conductor gateway candidate

This additive patch is for a disposable Imposter deployment. The reviewed browser gateway patch and published artifact stay pinned. The candidate enables the native route only when both native configuration options are present.

## Apply and test

Use a clean checkout of [Holo-Host/h2hc-linker](https://github.com/Holo-Host/h2hc-linker) at `cab242d32c988fe5e4e9fd06ebc82ed043541aa2`. Set `REVIEW` to the absolute path of this Imposter checkout.

```sh
git apply --index "$REVIEW/ci/sabotage/gameplay-gateway.patch"
test "$(git write-tree)" = 1d51b4dcecbcbf580d1c220f1b383fa3479c41d5
git apply --index "$REVIEW/ci/sabotage/native-conductor-gateway.patch"
test "$(git write-tree)" = 1f4b637d45fed4b8b89e1be68843dd6bd186ff5d
cargo +1.96.1 test --locked --lib -j 2
cargo +1.96.1 build --locked --bin h2hc-linker -j 2
```

The native overlay SHA-256 is `2c4049f5f6bd9c4b03cf9223dd407495ff788a3d93e95bb4c6688ab45c49ba52`. The underlying candidate commit is `0e88ab60521414374378e8238e7652131da3d3b3`. The gateway remains on Holochain 0.7.0 and Kitsune2 0.5.0. Its protocol crate carries the mobile adapter's MessagePack wire layouts compiled against those pins.

## Disposable deployment

1. Start the reviewed authority, bootstrap and relay fixtures for a host-bound deployment and the exact packaged hApp.
2. Configure the candidate as an authenticated loopback service with the existing SQLite session storage and local-authority fallback disabled. Set `H2HC_LINKER_NATIVE_DNA` to the fixture DNA and `H2HC_LINKER_NATIVE_DATA_DIR` to a private, persistent directory.
3. Forward `/conductor/v1` unchanged over WSS through the fixture's trusted TLS proxy. Keep `/admin/*` on the private listener.
4. Use the loopback admin API to admit the independently generated native guest key with `native_conductor`, `dht_read` and `dht_write`. Existing HWC keys retain the original admission capabilities. A native admission cannot also act as a browser session.
5. Pin the public receipt key from the gateway startup log in the native probe. Preserve the gateway key and both SQLite stores across restarts.

The native socket proves possession using a fresh Ed25519 challenge bound to the linker, DNA and Lair agent. It supports one cell per connection. It forwards typed DHT reads to authorities and checks native DHT publication authors, signatures and scope before signing a custody receipt. Native integrity validators still decide whether to accept DHT ops. Acknowledged custody and DHT validation are distinct. The gateway holds received validation receipts until the correct cell acknowledges them.

Generic remote calls, signals and browser role, kill and sabotage messages are unavailable on the native socket. The reviewed browser paths and their authorization checks remain in service. The native candidate requires separate acceptance with an original HWC Lobby host and independently verified encrypted role delivery before a gameplay deployment.
