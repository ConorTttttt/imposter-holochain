# Browser kill authorization

The kill feature extends the restricted gameplay transport from [sabotage PR #14](https://github.com/ConorTttttt/imposter-holochain/pull/14). The browser page passes an exact Lobby and RoleCommit plus a target seat and the observed body position. HWC owns the selected-cell checks, Lair signing, HPKE, trusted recipient enrollment, and durable replay reservations. The page sees its own verified role and public game state.

## Operation schema

| Boundary | Operation and scope |
| --- | --- |
| Page to installed HWC | `request_browser_kill({ round: { lobby, role_commit }, action: { victim_seat, x, y } })`. The top-level page must have installation permission, an authenticated, registered gateway lease, the selected native round, and a verified impostor role. `sent` means HWC submitted the guest's frame to its authenticated socket. |
| Gateway | `kill_request_v1` is operation 4 in the existing version-1 restricted envelope. It requires the independent `game_kill_request` sender capability, exact installed DNA registrations, and a recipient session with `game_role_deliver`. The gateway rechecks admission and socket generation before dispatch. |
| Trusted receiver | Requires the active forwarded lease, exact installed cell, selected Lobby and pinned RoleCommit, matching canonical sender seat, exact host, and current recipient key and epoch. It verifies both signatures, decrypts, then reserves the frame before invoking the typed native call. |
| Host coordinator | `apply_browser_kill` independently verifies the guest's signature, DNA and recipient, times and round. `start_local_browser_kill` is the protected host-local path. Both require the local host caller and a verified native role seal, then check the exact committed attacker and victim, liveness, cooldown, phase and pending terminal outcome. The gateway and key-enrollment checks run in HWC because the coordinator has no gateway lease. |
| Public death | `BrowserDeath { lobby, role_commit, victim_seat, x, y, request }` is a host-authored action indexed under the Lobby. Integrity checks host authorship, commitment and victim, bounds and timing, and duplicate victim/receipt on the host chain. The action publishes an opaque request digest and no attacker identifier, role opening, or signed intent. |
| Public report | `report_browser_body({ lobby, role_commit, death })` writes a reporter-authored `BrowserReportRequest`. The host consumes the exact death by opening a native meeting on its own chain and citing the signed request. Integrity verifies both actions and the committed reporter and victim. The accepted meeting clears bodies and cancels an active crisis before its deadline. |

The HPKE info is `imposter.h2hc.kill/hpke-v1`. The 113-byte plaintext is the raw 39-byte Lobby action, 10-byte payload, and 64-byte Ed25519 signature. The signed transcript is `IMPOSTER-HWC-KILL\x00\x01` followed by the raw DNA, Lobby, RoleCommit, sender and recipient hashes, attacker seat (u16), key epoch (u64), issue and expiration milliseconds (i64), request ID (16 bytes), and canonical payload. The payload is victim seat (u16), x (i32) and y (i32), with coordinates in integer map pixels within the ship bounds. Integers use big-endian encoding. Frames expire within 10 seconds. The kill and sabotage transcripts, outer operation bytes and HPKE contexts differ.

## Recovery

| Interruption point | Recovery |
| --- | --- |
| After nonce reservation, before native commit | The durable reservation binds the nonce to the entire outer signature. The exact fresh frame can enter the receiver again and must pass the current lease, key, round and native authorization checks before it can write. |
| After native commit, before receiver completion | The public death is also the receipt. Its opaque digest binds the complete signed intent. The host looks up the receipt on its source chain ahead of the live phase, victim and cooldown checks, and can repair its Lobby index and return the original action. A fresh eligible frame can recover the action at the receiver even if that same selected Lobby has ended. |
| After expiry, recipient-key rotation or a Lobby switch | Read public native history by the original Lobby. The ordinary guest page sends only in a playing round. Its `{sent:true}` means the gateway send completed, and the death projection supplies the gameplay outcome. |

The guest runtime reuses its pending signed frame for a fresh retry of the same target with a matching recipient key. The reservation stores the signature needed to match that retry. The sender's pending frame is held in memory and public history remains the recovery route after sender runtime replacement.

## Native event ordering

The host source chain orders deaths, accepted body meetings, ejections and terminal results. Integrity walks the preceding immutable chain segment for duplicate death by victim or receipt, repeat consumption of an exact death, and prior `GameResult` in the same Lobby. This guarantee is scoped to the valid host chain. Coordinator checks also merge relevant local records with indexed DHT evidence and use strict chain writes. Cross-author emergency meetings, reports, repairs and tasks may arrive at different times on different authorities.

| Interaction | Effective ordering |
| --- | --- |
| Kill and kill | One eligible exact request produces a death. The same receipt recovers it. A different request must pass liveness and the shared cooldown, which follows the latest of the RoleCommit, meeting resolution and native death in the one-impostor browser round. |
| Kill and emergency meeting | The kill checks the active meeting in the host's observed view. A guest-authored emergency can be in flight on another source chain. A meeting clears bodies at or before its native timestamp. |
| Kill and body report | The report names an exact committed death and a living reporter. The host checks the reporter and body again at consumption. Separate agents can file requests for the same body, and one initial host meeting can consume it. |
| Kill and crisis expiry | An active crisis permits a kill. The coordinator rejects a kill when the projected crisis is already expired at its sampled execution time. The sabotage timeline advances deadlines before applying entries at their native timestamp, with action hash used as the tie-breaker. |
| Repair and crisis expiry | Native repair requires a currently eligible living seat and exact active start and panel. The projection treats a repair timestamped at the deadline as too late. A qualifying earlier repair can affect the projection when observed, and a committed terminal result remains authoritative. Death releases Reactor holds. |
| Body report and emergency meeting | An already observed meeting can prevent report consumption or clear the body. Emergency calls are blocked during an observed active or expired critical crisis. A body meeting cancels a crisis only if the host opens it before the deadline. |
| Ejection and kill | A visible meeting blocks kills. Native ejection changes the same life projection and the meeting resolution resets the kill cooldown. A stale browser may display the old state until the ejection enters its native view. |
| Final task and parity | For the evidence observed at finalization, task completion or removal of the last impostor takes precedence over parity. An ordinary result takes precedence over crisis expiry, followed by report progression when play can continue. |
| Multiple terminal attempts | The host returns an existing result for the exact Lobby. Native integrity permits one `GameResult` on that host chain. Late evidence can change a provisional projection before finalization. |

Identical observed sabotage evidence gives the same timeline order. DHT delivery determines when each client has that evidence and when the host can act on it. A timely guest report or repair can arrive too late to affect host progression. The ordering contract uses native observations and source-chain ancestry, with the committed result settling the outcome.

## Trust boundaries

Concealed attacker authorization is host-mediated. Other validators can verify the public death and ancestry, then recount the result after the role reveal. They cannot independently establish the concealed attacker's role or signature before disclosure. The current result reveals the committed roles and still does not publish the initiating kill order. Routing exposes sender, host, commitment, operation and timing to the gateway.

Movement and body location are client-authoritative. The browser uses desktop range and line of sight for kills and reports. Signed movement authenticates who sent a position and cannot establish physical proximity. A frame already dispatched can be in flight when sender revocation takes effect. The receiving HWC rechecks its own lease and the native coordinator rechecks freshness at execution.
