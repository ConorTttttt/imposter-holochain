# Authenticated browser proximity voice

The accepted standalone voice implementation is `b2f8ce667ce8e0411d191a6d5ee8644184a7bb17`. Its documentation revision is `aa27011ac64a446201be4872be22bf8d070f42fd` on `feature/browser-proximity-voice`. The complete-game candidate is `8dc851efeaefe6103b6aa256749bc1aa96b48730`. [Draft voice PR](https://github.com/ConorTttttt/imposter-holochain/pull/18) · [Draft complete-game PR](https://github.com/ConorTttttt/imposter-holochain/pull/19)

| Complete-game integration | Revision |
| --- | --- |
| Hardened gameplay baseline | `30e10d7c027f770a8e6af39df4055aa58b3a1922` |
| Native kills and ghosts input | `8f841cabf58c6721c51908f3dc66436fae96b5e0` |
| Map and Maintenance Network input | `22ef370090c401e9f8ef8fe05816349ffed0e626` |
| Native sabotage input | `c3641c4de0a8a8704c2f18aa8dc3524ad4e8612f` |
| Live map-to-voice binding | `66d5fc620c55290d9c531f3341336438907f841d` |
| Combined installed-browser fixture | `58beee4c4a8756bd19644dc653f81d3a50ae3451` |

[Complete integration contract](browser-complete-integration-contract.md)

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
| Vents | The shared map's `players[].inVent` projection suppresses transmissions and playback for vented players. A native meeting clears occupancy. |
| New Game | Only the exact new Lobby may discover or target its peers. The UI discards old RTC state and requires fresh voice and microphone consent. |

The game page wires the production map directly to voice. Voice accepts a `BrowserMapView` sample for the selected native Lobby, RoleCommit, identity and phase. It reads the sampled positions, vent occupancy, and `occluded(from, to)` from the same effective walls and doors used for movement. Native `get_browser_game_state(lobby)` supplies life state and the sabotage projection. Voice uses the desktop hearing and wall attenuation constants and the shared role-based lights caps. [Map mechanics](browser-map-mechanics.md) · [Native death and ghosts](browser-kills-and-ghosts.md)

## Privacy and revocation

WebRTC encrypts media with DTLS-SRTP. The authentication service relays only signalling. TURN, when configured, forwards encrypted media. ICE may reveal network addressing information to connected peers or configured traversal services.

Honest senders detach their tracks for disallowed life-state and vent combinations, missing positions, and distances outside the largest applicable hearing radius. Sender policy follows each client's current native view and movement samples, so death and vent changes take effect as clients observe them. The sender uses the maximum configured hearing range for living recipients because their individual roles are private. Exact role-derived range and wall attenuation are enforced at the receiving client. A modified receiver with an attached stream can ignore its gain rules. Positions and vent flags relayed by browser players are client-reported. This mesh does not provide authoritative gameplay confidentiality.

Gateway revocation blocks admission and new signalling. The next admission check or native recheck closes the socket and honest peers tear down media when they observe the disconnection. Modified peers can retain an already negotiated direct media path independently of the signalling gateway. A prior Lobby can still support its results group if its admitted members deliberately reopen it. They cannot signal to members in a different selected Lobby.

## Ubuntu deployment and NAT

For an isolated Ubuntu candidate, build the exact complete-game revision with a dedicated HTTPS frontend, gateway identity and session database, native authority directory, and installed browser profiles. Run its bundled `backend/movement-relay.mjs` with the pinned Node version. Keep the Caddy route to the existing authenticated `/gameplay-movement` endpoint and forward the `imposter-voice-v1` WebSocket subprotocol. [Complete Ubuntu release guide](browser-complete-release.md)

```sh
node /srv/imposter-complete/backend/movement-relay.mjs \
  https://game.example.org 8095 33675 /var/lib/imposter-complete/sessions.sqlite
```

1. Start with direct ICE. Set `IMPOSTER_VOICE_STUN` to a comma-separated list of approved `stun:` or `stuns:` URLs if clients need server-reflexive candidates. Leave the variable unset to omit external STUN.
2. For optional TURN, install coturn on the Ubuntu TURN host with `sudo apt-get install coturn`. Use the bundle's `config/coturn.conf.example` to prepare `/etc/turnserver.conf`. Set the public realm and enable `use-auth-secret`. Generate a random shared secret with `openssl rand -hex 32` in a private session. Set `static-auth-secret` in coturn and the same value as `IMPOSTER_VOICE_TURN_SECRET` in the relay service's private environment file. Restrict both files to the accounts that need them and keep the secret outside the static site, shell history, and release archives.
3. Configure UDP and TCP listeners on `3478` and open that port for both transports. Configure `min-port=49160` and `max-port=49200` as in the example, or choose a larger range for the expected concurrent allocations. Open and forward the configured UDP relay range. Behind NAT, set the internal listener and relay addresses to the private interface and configure `external-ip=PUBLIC_IP/PRIVATE_IP`. Preserve relay port numbers through the NAT mapping.
4. Set `IMPOSTER_VOICE_TURN=turn:turn.example.org:3478?transport=udp,turn:turn.example.org:3478?transport=tcp` in the relay environment. For TURNS, install a trusted certificate and private key readable by coturn, configure `cert`, `pkey` and `tls-listening-port=5349`, allow TCP on that port, and advertise `turns:turn.example.org:5349?transport=tcp`. Enable and start the configured coturn service with `sudo systemctl enable --now coturn` on a dedicated TURN host, or restart that service after updating an existing candidate configuration. Restart the candidate movement relay to read its TURN settings.

The relay issues one-hour coturn HMAC credentials after successful native seat admission. A socket with TURN credentials reconnects ten minutes before expiry for fresh credentials. Coturn allocations and issued credentials have independent lifetimes.

For browser-side diagnostics, run this in the game page's developer console while voice is enabled. It reports RTP counts, candidate types, waveform levels and connection state.

```js
window.dispatchEvent(new CustomEvent("imposter:voice-diagnostics", {
  detail: result => console.log(result),
}));
```

Join the same native Lobby in installed Chromium and Firefox profiles, enable voice, and opt in to both microphones. Sample diagnostics twice during speech. For direct ICE, look for selected non-relay candidate types, rising audio RTP counters in both directions and a received waveform. To test TURN, set `IMPOSTER_VOICE_ICE_POLICY=relay` on the candidate relay, restart it and confirm both selected candidate types are `relay` while audio RTP and waveform checks still pass. Remove the override and restart the relay to return to direct-first service. Repeat from separate networks to validate the actual firewall and NAT paths. Published evidence should contain only aggregate waveform levels, candidate types, counters and timing.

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

The complete-game matrix passed on `8dc851efeaefe6103b6aa256749bc1aa96b48730`. The combined four-player fixture used actual installed Chromium and Firefox HWC profiles plus a separate replacement profile. It verified decoded live audio near another player, quiet playback after separation, the lights-out range, vent entry and exit, native death on every client, living-to-ghost audio, quiet living playback from a ghost, results group audio and a replacement Lobby with fresh consent. Native lockdown collision, reopening, body reporting, native meetings and ejection also passed in the same scenario. [Combined job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/job/141546109099)

The expanded combined fixture passed on `ed6a5bcae1dbeeb7ed8f1a19ce008aa0c0cefca7`, based on that complete-game revision. It used a natively dealt guest impostor and a Chromium-to-Firefox or Firefox-to-Chromium audio path. The capture source was synthetic. RMS is the median decoded signal level after receive gain. Packet and byte counts are the audio RTP increments across the same three samples.

| Live gameplay sample | Received RMS | RTP packets | RTP payload bytes |
| --- | ---: | ---: | ---: |
| Close together | 0.07052 | 65 | 5176 |
| Farther apart within hearing range | 0.04039 | 65 | 5265 |
| Clear path at wall-test distance | 0.03220 | 65 | 5265 |
| Behind the fixed wall at comparable distance | 0.01028 | 65 | 5265 |
| Open Bridge doorway | 0.06991 | 67 | 5265 |
| Native Bridge lockdown | 0.02101 | 69 | 5346 |
| Same doorway after native deadline | 0.06990 | 65 | 5265 |
| Before lights sabotage | 0.04938 | 66 | 5346 |
| Inside the smaller crew hearing radius with lights out | 0.06179 | 66 | 5346 |

The distant and lights-out out-of-range checks required three consecutive RMS samples below 0.001. The wall and closed-door samples kept receiving RTP while playback fell to approximately one-third of the corresponding clear sample. Door reopening restored both traversal and playback. [Expanded combined job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46382503717/job/141724847271) · [Anonymous waveform and RTP evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46382503717/artifacts/15359303943)

In the Maintenance Network, the guest impostor's microphone stayed enabled while all three WebRTC senders detached their tracks at entry and during linked hatch transitions. The remote listener went quiet and received audio again after exit. A native body report started a meeting while the impostor was vented. Living meeting audio reached all three peers, vent controls cleared when play resumed, and the next Lobby started with fresh vent and voice state.

After the native kill appeared on all four clients, the ghost still received the nearby living microphone. With only the ghost microphone enabled, all three of its WebRTC senders held no audio track and living playback stayed quiet. The meeting retained that restriction. Ejecting the impostor ended the round and results reattached the ghost microphone for all three peers. With four seats and one impostor, a second crewmate death would reach parity, so the active-round ghost-to-ghost rule has isolated policy coverage. [Expanded combined job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46382503717/job/141724847271)

The complete revision also passed three-player direct ICE and all six four-player forced-TURN pairs. The direct suite repeated microphone opt-in, mute, deafen, push-to-talk, actual relay and both browser process restarts, gateway revocation and readmission, replacement guest, cross-Lobby isolation and results voice. [Direct and recovery job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/job/141546109128) · [Forced TURN job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/job/141546109164) · [Release evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/job/141551755107)

The direct ICE, control and recovery checks and the four-player forced-TURN checks passed again alongside the expanded combined fixture on `ed6a5bcae1dbeeb7ed8f1a19ce008aa0c0cefca7`. [Follow-up direct and recovery job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46382503717/job/141724847396) · [Follow-up forced TURN job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46382503717/job/141724847211)

| Complete-game hosted measurement | Three players, direct ICE | Four players, forced TURN |
| --- | --- | --- |
| Connection establishment | 13–90 ms | 119–181 ms |
| RTP audio payload upload per profile | 65–98 kbit/s | 99–130 kbit/s |
| RTP audio payload download per profile | 65–129 kbit/s | 98–193 kbit/s |
| Decoded waveform RMS across profiles | 0.215–0.222 | 0.216–0.220 |

Direct media recovered in 1.99 s after the relay restart, 1.51 s after refresh, and 3.44 s after gateway readmission. The Chromium and Firefox process restart checks took 7.20 and 10.58 s, respectively, including profile and gateway readiness. Those restart samples were longer than the original 3.75 and 5.82 s samples. Both runs had comparable RTP payload rates. [Direct telemetry](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/artifacts/15335744617) · [TURN telemetry](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46326383506/artifacts/15336730382)

The 74 UI tests on the pinned Node 22.22.0 runtime cover signalling bounds, recipient and session binding, cross-Lobby rejection, revocation and phase policy, including ghost-to-ghost voice. The local mixed-browser native-membership fixture also measured real audio for wall attenuation, lights, vents, ghost meeting rules and results.

The mesh uses `n − 1` connections per player and `n(n − 1)/2` total. Each active sender can upload a separate Opus stream per peer. The hosted rates above are RTP payload bandwidth on a single machine. In a local three-Chromium run, the renderer main thread spent 5.4–5.8 ms executing tasks over a four-second live-audio sample and 5.4–7.7 ms over a muted sample. Whole-browser CPU and memory, total network traffic and separate-network performance remain unmeasured.
