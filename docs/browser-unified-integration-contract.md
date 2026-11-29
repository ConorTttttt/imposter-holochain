# Unified browser integration contract

The authoritative starting point is 41b8572fb768189f551749881466070dc9f16625. The gameplay donor is 88632f15a76491706b261c238c65e8c4ea3cf89f. Both descend from the Firefox baseline 968c6e1c4d66d852faeb534c9486019deadbadfb. Keep the repeatable release's native integrity, extension selection and dependency pins as the starting point.

## Identity and round selection

Use the installed DNA and exact native Lobby action to identify a round. Resolve its public code and confirm the player's signed join. After start, resolve the exact RoleCommit and its roster. Every gameplay write must carry or reference evidence that resolves to that Lobby. Queries, task evidence, meeting actions, vote openings, ejection and result must follow the same ancestry. Opening history selects one explicit game. A browser operation that began under a previous selection must never update the current view.

## Browser and extension

Bind map, task, meeting and chat controllers to the selected native snapshot. Dispose of sockets, pending callbacks and local vote state on selection change. HWC owns Lair signing, recipient keys, encrypted deliveries, immutable per-Lobby pins and Merkle verification. Only expose the player's authorized role view. Require exact DNA, agent, Lobby, RoleCommit, key epoch and authenticated lease before confidential operations. Preserve durable replay reservations across games and process restarts.

## Native and relay authorization

Retain the accepted restricted coordinator and gateway interfaces. Add only narrowly typed round-scoped operations after native validation and PR review. Relay admission requires a fresh challenge bound to origin, DNA, Lobby and agent, plus independent native evidence of membership. Signature verification alone proves key possession. A lobby code is public. Resolve membership before subscribing a socket or sending it frames. Bind meeting chat to its exact meeting.

## Parallel development

Integration owns release assembly, extension selection hooks, native round selection and validation, relay admission and shared acceptance drivers. Gameplay contributors can implement feature-specific rendering and controls against an explicit selected snapshot. Propose new writes and confidential authorization evidence on this PR before changing shared interfaces. Kill, vent and related feature branches are outside the extended candidate. The accepted sabotage implementation is integrated below.

## Open contracts

Native roster reads and HWC views can converge at different times. The relay admits a socket only after the native authority sees its seat. A receiving browser retains admitted messages for the current channel and displays them when its native view includes the sender. Hosted acceptance at 31f52d6 verified task and ballot progression and historical isolation across both games. The strengthened fixture also terminates and relaunches the relay process.

## Implemented interfaces on the draft branch

The page reads get_selected_browser_lobby and passes the resulting action to get_browser_game_state and get_browser_lobby_role. start_browser_round publishes the configured console pool. complete_browser_console accepts lobby and task_id. press_browser_emergency takes the Lobby action. browser_commit_vote, browser_reveal_vote and browser_resolve_meeting take lobby plus ballot. The ballot retains the existing vote request shape or, for tally, the meeting action. Native code checks the current meeting, seat and phase. HWC performs selected-Lobby authorization on these writes and checks the caller's verified crew receipt before console completion.

The relay uses the existing HWC signing interface with a fresh domain-separated origin, DNA, Lobby, agent and nonce transcript. It checks the pinned gateway's local registration and admission state and reads get_authoritative_game_view on a native authority using a function-limited signing grant. Its second allowed read, get_browser_game_state, checks the active meeting and living sender before relaying chat. It subscribes the socket to the confirmed Lobby action and periodically rechecks membership. Native validation binds browser meetings, task completions and ejections to roster evidence. Private operator acceptance is pending. Use the draft PR for interface changes.

## Extended candidate and shared event model

The frozen unified release remains at `94b0f7930344dbaab4da8deeb23c1088ba41829b`. The extended branch layers the sabotage implementation at `29322574548e3ca1ec9412d5cbb63861206c4acb` on that release. Kill, body reporting and ghosts still require their native integration. The death and body-report rows below define requirements for that work and are pending agreement with the gameplay contributors.

Every write resolves to the installed DNA, exact Lobby action and its unique RoleCommit. For existing interfaces that carry only a meeting or evidence action, resolve its immutable ancestry back to that same pair. A public lobby code may discover a Lobby but cannot authorize a write. A replacement view or reconnect does not change an operation's round binding.

| Event | Round evidence and authority |
| --- | --- |
| Death | For browser kills, require an immutable death action tied to the exact committed victim seat and round. The existing desktop KillReport is victim-authored. Any browser design must specify who attests to the death, which evidence proves eligibility, and how the public record preserves the impostor's role secrecy. |
| Body report | Require the exact native death action, a living committed reporter and a reportable victim. Consume that body once in the round through an authoritative meeting transition. A browser-local body marker is a rendering hint. |
| Meeting | Bind the meeting and all ballots to the same Lobby and RoleCommit. Emergency initiation checks the living caller and current crisis state. A body report must cite a death, including when used to interrupt a crisis. |
| Sabotage start | A host-authored link binds the RoleCommit and Lobby. The host checks the encrypted and signed guest intent against its sealed roster and the native phase. The start publishes the type and replay digest. |
| Crisis cancellation and repairs | A qualifying meeting opened before the deadline or the required repair set clears the crisis. Each repair cites the exact start and native panel. Apply native timing rules and require distinct living participants where the crisis rules call for them. An expired crisis blocks ordinary emergency calls while the host finalizes its result. |
| Ejection | Verify the exact meeting and role roster, re-tally the cited reveals, check the resolved seat and count it once as a death for that round. |
| Terminal result | Use the sole host-authored GameResult and its cited role reveal, ballot or death evidence, task completions, or expired crisis. The current coordinator first evaluates ordinary win rules from its observed evidence, then falls back to expired crisis. Later operations must observe the completed round and retries return the existing result. |
| Concurrent events | Sabotage projection orders observed native actions by signed action timestamp and action hash. DHT convergence can initially give peers different inputs. Kill and body-report integration must define authoritative ordering for competing meetings, kills and terminal transitions before enabling those writes. |
| Idempotent retry | Refresh the exact round before retrying. A completed host result and repeated lobby/index writes recover by immutable action identity. Reject replayed sabotage nonces and duplicate repairs. Key future death and report retries by their immutable round event identity. |

Native integrity can check signed authors and timestamps, referenced evidence and its ancestry, committed seats, ballot recounts, and expiry arithmetic. Host authorization is required for the confidential starter's role, and native evidence does not establish physical range in the browser map. DHT reads cannot prove the absence of unseen competing repairs, deaths or meetings. Integrity rejects a second browser RoleCommit or GameResult for the same Lobby on the same host chain and rejects competing successors after the predecessor result. The source-chain check cannot see an undiscovered fork or prove that the host observed all eligible DHT events. Keep the frozen release and the extended candidate on separate installations and runtime state.
