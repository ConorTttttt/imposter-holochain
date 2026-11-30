# Browser sabotage contract

Browser sabotage reads and writes are scoped to the installed DNA, a native `Lobby` action and the single native `RoleCommit` for that Lobby. A lobby code identifies a lobby for joining. After selection, use the Lobby action hash. HWC maintains the selected action and the pinned RoleCommit for that action. A historical round can still be read through `get_browser_game_state`.

## Browser interfaces

`get_browser_game_state(lobby)` provides `browser_sabotage` for started, unfinished browser games. The view includes `lobby`, `role_commit`, `sampled_at_ms`, `lights` and `comms` start action hashes, the active `doors` with room IDs and `until_ms`, and `crisis` with its start action, kind, `ends_at_ms` and panel states. Each category has its own `*_ready_at_ms`. `expired_crisis` provides the exact start action and kind while the host is finalizing the result. These are native timestamps in epoch milliseconds. The client advances the countdown from the latest sample with its monotonic clock. The `GameResult` remains the source of truth for the winner.

| Operation | Input and boundary |
| --- | --- |
| `request_browser_sabotage` | HWC page-facing operation with `{round: {lobby, role_commit}, action}`. HWC verifies the installed identity, top-level authorized origin, a live registered gateway session, the exact selected round and the caller's verified impostor role. Allowed kinds are `lights`, `comms`, `doors` with `room`, and `crisis` with `reactor`, `life_support` or `nav_drift`. |
| `start_local_browser_sabotage` | Internal HWC call for a host with a verified impostor role. The coordinator uses the local host identity, exact native roster and role seal. |
| `apply_browser_sabotage` | Internal host HWC call after a restricted encrypted request. The coordinator verifies the guest's Ed25519 signature, DNA, round, recipient, freshness and sealed impostor role. Both start paths return a native action only inside the extension. |
| `repair_browser_sabotage` | HWC page-facing operation with `{round: {lobby, role_commit}, start, panel}`. The coordinator checks current phase, living seat, exact active start, panel, deadline and duplicate evidence. Lights and communications use panel 0. Critical panels use the indices from `CRISES` in `ui/src/game/world.ts`. |
| `finish_browser_round` | The existing host operation finishes an expired crisis using its exact start action. Integrity verifies the matching host, Lobby and RoleCommit, the crisis kind, elapsed time and the claimed impostor victory. |

The selected map passes the `SabotageBinding` in `ui/src/browser/sabotage.ts`. `closedSabotageRooms` resolves room IDs from native expiry. Use the same IDs for both `wallsWith` and door rendering. `sabotageVision` applies desktop vision caps to the current role and life state. Updates for another Lobby must be discarded. Dead impostors retain sabotage access. Repair remains a living-seat action, including living impostors, as on desktop.

## Confidential transport and trust

Guest starts use `sabotage_request_v1` on the authenticated H2HC socket. The candidate gateway requires the independent `game_sabotage_request` sender capability and a registered target session with `game_role_deliver`. The distinct `kill_request_v1` route requires `game_kill_request`. Role requests and deliveries reuse the same envelope and retain operation bytes 1 and 2. The gateway parses canonical hash, ID, timestamp and ciphertext fields, verifies the sender signature and checks authenticated sender registration and admission at enqueue. At dispatch it rechecks both sessions, capabilities, current registrations and expiry. It budgets up to four valid, admitted gameplay envelopes per sender identity per one-second window across sockets and operations. It rejects WebSocket text messages above 8192 bytes before JSON parsing. This application limit applies after WebSocket assembly. The bounded non-blocking recipient queue can refuse frames under load.

The shared outer header uses an operation byte, raw 39-byte DNA, sender, recipient and RoleCommit hashes, seat (u16), recipient key ID (16), epoch (u64), message ID (16), creation and expiry milliseconds (u64) and a reply flag. The flag is zero for gameplay. The HPKE associated data is `IMPOSTER-H2HC-ROLE-AAD\x00\x01` followed by this header. The Lair signature covers the separate `IMPOSTER-H2HC-ROLE-SIGNED\x00\x01` prefix, header, 32-byte HPKE encapsulated key, u32 ciphertext length and ciphertext. HPKE uses X25519, HKDF-SHA256 and AES-256-GCM. Work in [wire.mjs](../compatibility/hwc-imposter-compatibility/private-role/wire.mjs) shares the typed encoding, signature and authenticated opening.

| Operation | HPKE info and encrypted intent |
| --- | --- |
| Sabotage, byte 3 | `imposter.h2hc.sabotage/hpke-v1`. The 105-byte plaintext is Lobby (39), command (2) and Ed25519 signature (64). Command pairs are `(0,0)` for lights, `(1,0)` for communications, `(2,room)` for lockdown and `(3,kind)` for a crisis, where kind 0/1/2 is reactor/life support/navigation. |
| Kill, byte 4 | `imposter.h2hc.kill/hpke-v1`. The 113-byte plaintext is Lobby (39), victim seat (u16), coordinates (i32 each) and Ed25519 signature (64). The wire bounds the seat and coordinates. The kill executor must establish native authorization independently. |

The inner signature binds DNA, Lobby, RoleCommit, sender and recipient as raw 39-byte hashes, followed by recipient epoch (u64), issue and expiry milliseconds (i64), nonce (16) and the typed command. Use `IMPOSTER-HWC-SABOTAGE\x00\x01` for sabotage and `IMPOSTER-HWC-KILL\x00\x01` for kills. Kills additionally bind the sender seat (u16) before the epoch. Integers are big endian. A gameplay intent lasts at most ten seconds. These are allowlisted operations with fixed encodings and fixed native functions.

HWC checks the live installed Lair identity, selected Lobby, pinned RoleCommit, native roster, current recipient key and both signatures. The sender reads native-signed recipient enrollment and enforces its durable epoch floor. The host uses the active non-extractable X25519 key and rechecks the local key ID, epoch, selected Lobby and socket lease before invoking the sandboxed native executor. Rotating the key rejects unopened traffic addressed to the old epoch. Revocation or rotation during a native call can still race with its write.

## Duplicate execution and outcomes

The HWC ledger scopes a nonce to DNA, sender and recipient and binds the reservation to the verified outer signature. The same signed frame can resume that reservation while it is fresh and its session, round and key remain eligible. Another signature with the same nonce is rejected, including one from another operation or round. Legacy role reservations retain their one-shot behavior.

For sabotage the host's committed source-chain action is the outcome. Native execution derives the public request digest from the DNA, Lobby, RoleCommit, sender and nonce. A repeat with the same command returns the original start hash when found on the host chain. A command change with the same digest is denied. Native link creation uses strict source-chain ordering. HWC serializes gameplay writes in the active extension. A concurrent stale native write must fail rather than rebase. The outcome lookup uses the local source chain as well as the DHT projection so that stale network reads do not turn a committed write into a fresh effect.

| Failure | Outcome |
| --- | --- |
| The same frame arrives twice | A repeat returns the committed hash if the original native write succeeded and the original frame remains eligible. |
| HWC stops after reserving the nonce | The same fresh frame can re-enter. If no native write exists, it can apply once if the action remains available. |
| The host stops after committing or loses the native response | The local chain link is already the durable outcome. A fresh eligible retry recovers its hash without writing another start. |
| Sender loses its enqueue acknowledgement | The gateway has no native outcome. Only a resend of the identical signed frame uses the reservation. The current page API creates a new signed request for a new click and provides no guest receipt or durable sender outbox. |
| Original frame expires, key rotates, or the round leaves play | HWC rejects further execution through this route. Previously committed public evidence remains in the round's native history. |

The gateway's `role_queued_v1` response and the guest's `{sent:true}` value are transport observations. The request-bound action hash stays inside the host HWC. Even with durable reservation, native execution and delivery of an acknowledgement can fail at different times.

## What each party can observe

| Party | Visibility and authority |
| --- | --- |
| Ordinary players | A `BrowserSabotage` link from RoleCommit to Lobby carries the sabotage type and a nonce-derived digest. The host is its author. Repairs publicly identify their authors and precise starts. Gameplay, timing and the final role reveal can support inference. |
| Host | The host already holds everyone's sealed role assignments. Its HWC verifies the sender and decrypts the exact command. The coordinator checks the signed intent and sealed roster before writing. |
| Gateway | Observes initiating identity, recipient, operation class, DNA, RoleCommit, seat, epoch, nonce, ciphertext size and timing. It can associate an agent with a sabotage request and trace the public commitment to its Lobby. It does not decrypt the command. Public effects and traffic timing can support inference. |
| Native validators | Can verify public authorship, action ancestry and the applicable round and timing evidence. The guest intent and private role opening are absent from the public record, so hidden impostor authorization depends on the host path. |
| Modified client | A modified page can correlate its own actions with public effects, timings and reveals. A modified guest extension can read its own plaintext and use its own Lair identity. The host session and host-native write authority remain separate. A compromised host can inspect all guest intents it receives and can abuse its trusted authority. |

## Revocation boundary

The gateway serializes the last authorization check and socket send with administrative revocation. An administrative revocation completed before that check prevents the queued request from being dispatched. A write that has already started may deliver before revoke finishes, and bytes already handed to the socket may arrive afterwards. Socket replacement and expiry are checked at dispatch. The host checks its own installed context and socket lease before execution. That local probe observes host revocation once the connection state reflects the gateway close. It has no proof of current sender admission.

The remaining window runs from the gateway's final dispatch authorization until the host starts the native write. An already dispatched request can pass the host's checks after sender revocation, until its signed expiration as observed on the host clock. Native execution checks the expiry again just before the link write. The resulting operation may finish after revocation or expiry. A stronger design would have the host ask the gateway to consume a short-lived one-use permit tied to both socket leases and the exact signed frame immediately before calling native. That would move the point of authorization later. An already issued permit could still race with the write because the gateway and native source-chain commit use separate authorities and transactions.

## Native death and meeting integration

Sabotage uses the native alive/dead projection and meeting records for the selected round. The combined validation branch consumes Agent 2's native `BrowserDeath` records from that index. Its timeline applies death, repairs and meetings by native action timestamp and action hash. Death releases an ongoing Reactor hold and preserves completed Life Support and Navigation Drift fixes. The coordinator denies repair by a dead seat. A dead impostor retains sabotage eligibility while its round is still playable. An ejection of the only impostor normally ends the round.

Agent 2's host-mediated report references the exact death in the same round and consumes the body once as part of opening a meeting. A meeting action before the deadline cancels the active crisis. A report request that reaches the host too late cannot erase expiry. Emergency calls are denied during an active critical crisis or while its result is pending. The combined branch also denies new task completions after observed native expiry. Native authorities and browser views can observe events at different times while evidence propagates. [Candidate build and release evidence](browser-gameplay-gateway-release.md)

## Gateway security review

| Scenario | Implemented boundary and evidence |
| --- | --- |
| Operation substitution | Operation bytes bind the outer signature and HPKE AAD. The host verifies the operation-specific inner transcript before using its fixed native function. Hosted gateway domain and operation substitution regressions passed. |
| Wrong recipient and cross-round replay | Dispatch binds the registered recipient and sender to the signed DNA and current sockets. HWC checks the recipient key, selected Lobby and RoleCommit. Native uses the exact round and sealed roster. Installed acceptance covers wrong identity and scope. |
| Key rotation and stale recipient epochs | HWC checks the native-signed enrollment, durable epoch floor and active host key before execution. The gateway sees only the signed key identifier and epoch. The HWC and native write boundary remains subject to the in-flight window above. |
| Revoked sender or host and replacement | Admission and both socket generations are checked again at dispatch. Pending revocation, invalidated sessions and replacement registrations have gateway regression coverage. Host-side rechecks can reject a revoked or replaced local lease once the extension observes it. |
| Malformed payloads and oversize | The gateway rejects text above 8192 bytes after WebSocket assembly and rejects invalid typed fields, hashes, encodings, signatures and operation-specific ciphertext sizes. The gateway suite covers malformed hashes and field sizes. |
| Rate limit and concurrent requests | The budget is shared by one authenticated Lair identity across both gameplay operations, DNA registrations and sockets in a single gateway process. Concurrent budget updates are serialized. The fixed-window limit can allow adjacent bursts at its boundary. The limiter is local to the process and resets on gateway restart. Queue acceptance and native application are separate. |
| Reconnect and outcomes | Pending gateway messages belong to their original socket generations. The queue provides no recovery across reconnect. Native source-chain outcomes are the recovery authority for eligible identical signed intents. Agent 2's kill path binds the receipt to the full signed transcript and checks the existing receipt on the host chain. Sabotage keeps its committed start hash inside host HWC. After expiry or a round switch, read the public result or effect from the exact native round. |

The reviewed gateway build passed 199 hosted library tests, including domain separation, operation substitution, per-identity budgeting, malformed input and pending revocation. The combined branch adds evidence from installed Chromium and Firefox for native deaths, reports and revoked sessions. A host-to-gateway execution-time admission probe could narrow the window with the current authenticated transport. A gateway permit and native write would still be separate transactions. Durable reservation provides replay protection and a basis for recovering committed results. Native commit, gateway enqueue and receipt delivery remain distinct events. [Gateway test job](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762/job/141350280071) · [Kill receipt contract](https://github.com/ConorTttttt/imposter-holochain/blob/validation/browser-gameplay-gateway/docs/browser-kill-authorization-contract.md)
