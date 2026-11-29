# Browser kill authorization

The kill feature extends the restricted gameplay transport from [sabotage PR #14](https://github.com/ConorTttttt/imposter-holochain/pull/14). The browser page passes an exact Lobby and RoleCommit plus a target seat and the observed body position. HWC owns the selected-cell checks, Lair signing, HPKE, trusted recipient enrollment, and durable replay reservations. The page sees its own verified role and public game state.

## Operation schema

| Boundary | Operation and scope |
| --- | --- |
| Page to installed HWC | `request_browser_kill({ round: { lobby, role_commit }, action: { victim_seat, x, y } })`. The top-level page must have installation permission, an authenticated, registered gateway lease, the selected native round, and a verified impostor role. `sent` means the gateway queued the guest's frame. |
| Gateway | `kill_request_v1` is operation 4 in the existing version-1 restricted envelope. It requires the independent `game_kill_request` sender capability, exact installed DNA registrations, and a recipient session with `game_role_deliver`. The gateway rechecks admission and socket generation before dispatch. |
| Trusted receiver | Requires the active forwarded lease, exact installed cell, selected Lobby and pinned RoleCommit, matching canonical sender seat, exact host, and current recipient key and epoch. It verifies both signatures, decrypts, then reserves the frame before invoking the typed native call. |
| Host coordinator | `apply_browser_kill` independently verifies the guest's signature, DNA and recipient, times and round. `start_local_browser_kill` is the protected host-local path. Both require the local host caller and a verified native role seal, then check the exact committed attacker and victim, liveness, cooldown, phase and pending terminal outcome. The gateway and key-enrollment checks run in HWC because the coordinator has no gateway lease. |
| Public death | `BrowserDeath { lobby, role_commit, victim_seat, x, y, request }` is a host-authored action indexed under the Lobby. Integrity checks host authorship, commitment and victim, bounds and timing, and duplicate victim/receipt on the host chain. The action publishes an opaque request digest and no attacker identifier, role opening, or signed intent. |
| Public report | `report_browser_body({ lobby, role_commit, death })` opens a reporter-authored native meeting. The coordinator requires a living seat and an unreported and uncleared body during play. Integrity requires the report to cite the exact earlier host-authored death and victim. The report clears bodies and cancels an active crisis before its deadline. |

The HPKE info is `imposter.h2hc.kill/hpke-v1`. The 113-byte plaintext is the raw 39-byte Lobby action, 10-byte payload, and 64-byte Ed25519 signature. The signed transcript is `IMPOSTER-HWC-KILL\x00\x01` followed by the raw DNA, Lobby, RoleCommit, sender and recipient hashes, attacker seat (u16), key epoch (u64), issue and expiration milliseconds (i64), request ID (16 bytes), and canonical payload. The payload is victim seat (u16), x (i32) and y (i32), with coordinates in integer map pixels. Integers use big-endian encoding. Frames expire within 10 seconds. The kill and sabotage transcripts, outer operation bytes and HPKE contexts differ.

## Retry and ordering

A guest retry for the same target while the frame is fresh reuses the original signed frame. The durable replay ledger accepts an existing reservation for recovery only when the entire outer signature matches. Each native guest kill binds its receipt digest to the complete signed transcript. The coordinator looks for that receipt on the host source chain before applying live phase, victim and cooldown checks. A retry after a successful commit can recover its existing action, including when the same Lobby has ended. If the first attempt never committed, the fresh exact request still has to pass every native check. After expiration or a Lobby change, clients recover the public outcome from native state.

The browser currently seats one impostor. Cooldown follows the latest of the RoleCommit, last meeting resolution, and last native death, so no stable attacker identifier is needed. The host computes parity, task completion, and elimination from observed evidence and uses crisis expiry if the ordinary win check has no outcome. The host's chain permits one terminal result per Lobby. Kill authorization checks both local chain state and the round projection before writing.

A report whose body or meeting is already visible is rejected. If two independent source chains report the same death before learning of each other, both signed report actions can exist. Once both are observed, the projection selects the earliest timestamp and action hash. A client can temporarily see a different meeting during that propagation window. Atomic consumption across reporter chains and atomic ordering between a remote report and a concurrent host kill remain open integration work.

## Trust boundaries

Concealed attacker authorization is host-mediated. Other validators can verify the public death and ancestry, then recount the result after the role reveal. They cannot independently establish the concealed attacker's role or signature before disclosure. The current result reveals the committed roles and still does not publish the initiating kill order. Routing exposes sender, host, commitment, operation and timing to the gateway.

Movement and body location are client-authoritative. The browser uses desktop range and line of sight for kills and reports. Signed movement authenticates who sent a position and cannot establish physical proximity. A frame already dispatched can be in flight when sender revocation takes effect. The receiving HWC rechecks its own lease and the native coordinator rechecks freshness at execution.
