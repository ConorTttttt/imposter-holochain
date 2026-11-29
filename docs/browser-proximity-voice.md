# Authenticated browser proximity voice

Draft implementation on `feature/browser-proximity-voice`, based on extended gameplay at `9afe05959cf4a735e5da7c64e0337da4bc422405`. It includes the previously accepted movement and chat relay from `94b0f7930344dbaab4da8deeb23c1088ba41829b`. [Draft PR](https://github.com/ConorTttttt/imposter-holochain/pull/18) · [Extended integration](https://github.com/ConorTttttt/imposter-holochain/pull/16) · [Accepted movement and chat](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46196169333)

## Controls and media

Select **Enable voice** to join and listen. Select **Start microphone** separately to grant capture for the selected input. **Release microphone**, **Disable voice**, leaving the selected Lobby, and reloading release the track. Signalling loss closes the peer connections. A transient relay restart preserves the mic choice in the current page, and a policy rejection releases the mic.

**Mute** detaches the microphone from all senders. **Deafen** silences playback and detaches the microphone. **Push-to-talk** keeps the sender detached until you hold **V** or **Hold to talk**. Changing microphone input replaces the old capture. **Resume audio** provides a trusted gesture when browser playback policy blocks audio. The speaking indicator uses the received waveform after spatial gain.

The desktop `ui/src/peerkit/voice.ts` supplied the deterministic offerer, audio transceiver, muted media element and per-peer gain/analyser design. The browser implementation uses the existing movement challenge and native membership reader, the shared `ui/src/game/world.ts` geometry and attenuation constants, and `sabotageVision` from `ui/src/browser/sabotage.ts`. The voice module implements disposal and trickle ICE lifecycle in the browser. Desktop PeerKit still uses its own data-channel transport.

## Signalling

The browser opens a separate connection to the existing same-origin `/gameplay-movement` URL using WebSocket subprotocol `imposter-voice-v1`. Caddy forwards this path to the same relay process as movement and chat. Existing movement/chat frames retain their original lane and bounds.

1. The relay issues a fresh nonce. The exact-origin challenge commits to origin, installed DNA hash, native Lobby action, agent key and nonce. HWC signs the derived movement transcript.
2. The relay verifies the signature, checks exact installed DNA and live gateway admission/registration, and reads authoritative native seat evidence. The voice lane also admits members of an ended Lobby for results conversation.
3. The relay sends `{ready, lobby, session, iceServers, iceTransportPolicy, expiresAt?}`. `session` is a random 128-bit socket identifier. The `voice-peers` snapshot carries authenticated `{agent, session}` pairs for the exact DNA and Lobby and is updated on join and disconnect.
4. A `voice-signal` addresses `lobby, to, session, attempt`, with one of three payloads: `offer` with `sdp` and an ICE restart flag, `answer` with `sdp`, or `ice` with a single candidate and its media index or mid. The relay stamps `from` from the authenticated sender. The receiver checks both sessions, the selected Lobby, the native roster and the current attempt. An older recipient session is dropped. The lexicographically lower agent key makes offers. ICE is queued until the applicable description is ready. A retry starts a fresh ICE generation on a stable connection, with peer recreation available if negotiation fails.

The voice lane bounds frames to 12 KiB, SDP to 8,192 ASCII characters with a single audio media section, and candidates to 1,024 characters. Signalling has a 96-message burst and refills at 24 messages per second per socket. The relay checks current gateway admission for sender and recipient on dispatch and rechecks native membership every 10 seconds. It closes an honest client's connections on socket loss or roster removal. There is no added gateway RPC, coordinator function, H2HC remote call, or H2HC signal.

## Phase rules and data sources

| Phase | Policy |
| --- | --- |
| Lobby and results | Voice group for the verified members in that Lobby. |
| Playing | Full volume inside 40% of the listener's hearing radius, fading to zero at the edge. The projected wall, closed-door and airlock geometry applies desktop muffling. Native lights cap vision-derived hearing per role. |
| Meeting | Desktop group voice. Living players cannot hear ghosts. Ghosts can hear living players and other ghosts. |
| Ghosts | Ghost senders detach their track for living recipients. Ghost-to-ghost speech is global during a round. |
| Vents | Voice policy suppresses local and remote vented players. Vent state is currently covered by a fixture. Activation needs the shared map's `players[].inVent` projection. |
| New Game | Only the exact new Lobby may discover or target its peers. The UI discards old RTC state and requires fresh voice and microphone consent. |

Map positions use the same browser movement sample and occlusion geometry as the map. The Agent 4 handoff is `BrowserMapView.players[].position`, `players[].inVent`, and `occluded(from, to)`. The native death source is Agent 2's `get_browser_game_state(lobby).players[].dead`. That field is already consumed by the voice policy. The live kill and vent paths remain on feature branches and require combined acceptance after integration. Agent 3's native lights and door snapshots are already in the extended base. [Map mechanics](https://github.com/ConorTttttt/imposter-holochain/blob/feature/browser-map-mechanics/docs/browser-map-mechanics.md) · [Native death and ghosts](https://github.com/ConorTttttt/imposter-holochain/blob/feature/browser-kills-and-ghosts/docs/browser-kills-and-ghosts.md)

## Privacy and revocation

WebRTC encrypts media with DTLS-SRTP. The authentication service relays only signalling. TURN, when configured, forwards encrypted media. ICE may reveal network addressing information to connected peers or configured traversal services.

Honest senders detach their tracks for disallowed life-state and vent combinations, missing positions, and distances outside the largest applicable hearing radius. The sender uses the maximum configured hearing range for living recipients because their individual roles are private. Exact role-derived range and wall attenuation are enforced at the receiving client. A modified receiver with an attached stream can ignore its gain rules. Positions and vent flags relayed by browser players are client-reported. This mesh does not provide authoritative gameplay confidentiality.

Gateway revocation blocks admission and new signalling. The next admission check or native recheck closes the socket and honest peers tear down media when they observe the disconnection. Modified peers can retain an already negotiated direct media path independently of the signalling gateway. A prior Lobby can still support its results group if its admitted members deliberately reopen it. They cannot signal to members in a different selected Lobby.

## Ubuntu deployment and NAT

For an isolated Ubuntu candidate, follow the extended release instructions with a dedicated frontend origin, gateway identity and DB, authority directory, installed browser profiles and loopback ports. Build and verify the feature package at its exact Git revision. Run its bundled `backend/movement-relay.mjs` using the pinned Node version. Keep the existing Caddy WebSocket route and native authority signing grant. [Extended deployment guide](browser-extended-release.md)

```sh
node /srv/imposter-voice/backend/movement-relay.mjs \
  https://voice.example.org 8093 33665 /var/lib/imposter-voice/sessions.sqlite
```

Direct ICE is the default. Set `IMPOSTER_VOICE_STUN` to a comma-separated list of operator-approved `stun:` or `stuns:` URLs to add server-reflexive candidates. Configure `IMPOSTER_VOICE_TURN` with `turn:` or `turns:` URLs and put `IMPOSTER_VOICE_TURN_SECRET` in a protected relay service environment file to enable optional TURN. Coturn should use `use-auth-secret`, a matching `static-auth-secret` and a configured `realm`. Expose its configured listener and UDP relay port range. Configure the external address when coturn sits behind NAT, and use a valid certificate for TURNS. Keep the shared secret outside the static site and release archives.

The relay issues one-hour coturn HMAC credentials only after successful voice admission. A socket with TURN credentials reconnects ten minutes before expiry to obtain fresh credentials. Coturn allocations and issued credentials have independent lifetimes. For an isolated forced-TURN check, set `IMPOSTER_VOICE_ICE_POLICY=relay` on that relay. Public TURN infrastructure is optional for direct-media acceptance.

For browser-side diagnostics, run this in the game page's developer console while voice is enabled. It reports RTP counts, candidate types, waveform levels and connection state.

```js
window.dispatchEvent(new CustomEvent("imposter:voice-diagnostics", {
  detail: result => console.log(result),
}));
```

## Evidence and performance

Both hosted suites passed on `b2f8ce667ce8e0411d191a6d5ee8644184a7bb17` with installed HWC profiles, genuine Lair identities, and native Lobby membership. The three-player suite used direct ICE in both Lobbies. The four-player suite verified all six pairs over forced TURN. Each browser sent and received increasing RTP packet counts and decoded the remote synthetic tone. Firefox's measured receive RMS was 0.215–0.219 in the direct runs and 0.217 in the four-player forced-TURN run. The published reports contain numeric telemetry and stage results. [Successful hosted run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46299405832) · [Three-player job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46299405832/job/141460997716) · [Four-player job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46299405832/job/141460997709)

| Hosted measurement | Three players, direct ICE | Four players, forced TURN |
| --- | --- | --- |
| Peer connections per profile | 2 | 3 |
| Connection establishment | 9–86 ms | 120–154 ms |
| RTP audio payload upload per profile | 65–98 kbit/s | 97–130 kbit/s |
| RTP audio payload download per profile | 65–130 kbit/s | 97–193 kbit/s |

The three-player run passed microphone opt-in, mute, deafen, push-to-talk, and two independent native Lobbies with actual media and results voice. The replaced guest was excluded from the new Lobby's mesh. Media recovered in 2.64 s after the relay process restart, 1.48 s after a browser refresh, 3.75 s after the Chromium process restart, 5.82 s after the Firefox process restart, and 3.43 s after gateway revocation and re-admission. The four-player run also passed native game progression and results voice. [Recovery and isolation evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46299405832/job/141460997716)

The hosted fixture uses a generated Chromium tone, the Firefox synthetic capture device, a private PulseAudio null sink, and disposable loopback coturn. Firefox needs the audio socket in GeckoDriver's environment before launch. Loopback ICE and UDP/TCP TURN allow forced media on the single-host runner. Those adjustments are scoped to fixture runs.

The 71 local UI tests include signalling bounds, recipient and session binding, cross-Lobby rejection, revocation and phase-policy coverage. Additional local mixed-browser tests played actual audio through the production voice controls against a native-membership fixture. They verified distance attenuation, shared wall muffling, lights-out range, vent muting, ghost meeting rules and results audio. Native kill and vent acceptance still requires the combined integration branches.

The mesh uses `n − 1` connections per player and `n(n − 1)/2` total. Each active sender can upload a separate Opus stream per peer. In a local three-Chromium run, the renderer main thread spent 5.4–5.8 ms executing tasks over a four-second live-audio sample and 5.4–7.7 ms over a muted sample. Whole-browser CPU overhead remains unmeasured.
