# Unified browser integration contract

The authoritative starting point is 41b8572fb768189f551749881466070dc9f16625. The gameplay donor is 88632f15a76491706b261c238c65e8c4ea3cf89f. Both descend from the Firefox baseline 968c6e1c4d66d852faeb534c9486019deadbadfb. Keep the repeatable release's native integrity, extension selection and dependency pins as the starting point.

## Identity and round selection

Use the installed DNA and exact native Lobby action to identify a round. Resolve its public code and confirm the player's signed join. After start, resolve the exact RoleCommit and its roster. Every gameplay write must carry or reference evidence that resolves to that Lobby. Queries, task evidence, meeting actions, vote openings, ejection and result must follow the same ancestry. Opening history selects one explicit game. A browser operation that began under a previous selection must never update the current view.

## Browser and extension

Bind map, task, meeting and chat controllers to the selected native snapshot. Dispose of sockets, pending callbacks and local vote state on selection change. HWC owns Lair signing, recipient keys, encrypted deliveries, immutable per-Lobby pins and Merkle verification. Only expose the player's authorized role view. Require exact DNA, agent, Lobby, RoleCommit, key epoch and authenticated lease before confidential operations. Preserve durable replay reservations across games and process restarts.

## Native and relay authorization

Retain the accepted restricted coordinator and gateway interfaces. Add only narrowly typed round-scoped operations after native validation and PR review. Relay admission requires a fresh challenge bound to origin, DNA, Lobby and agent, plus independent native evidence of membership. Signature verification alone proves key possession. A lobby code is public. Resolve membership before subscribing a socket or sending it frames. Bind meeting chat to its exact meeting.

## Parallel development

Integration owns release assembly, extension selection hooks, native round selection and validation, relay admission and shared acceptance drivers. Gameplay contributors can implement feature-specific rendering and controls against an explicit selected snapshot. Propose new writes and confidential authorization evidence on this PR before changing shared interfaces. Kill, sabotage, vent and related feature branches are outside this candidate.

## Open contracts

Native roster reads and HWC views can converge at different times. The relay admits a socket only after the native authority sees its seat. A receiving browser retains admitted messages for the current channel and displays them when its native view includes the sender. Hosted acceptance at 31f52d6 verified task and ballot progression and historical isolation across both games. The strengthened fixture also terminates and relaunches the relay process.

## Implemented interfaces on the draft branch

The page reads get_selected_browser_lobby and passes the resulting action to get_browser_game_state and get_browser_lobby_role. start_browser_round publishes the configured console pool. complete_browser_console accepts lobby and task_id. press_browser_emergency takes the Lobby action. browser_commit_vote, browser_reveal_vote and browser_resolve_meeting take lobby plus ballot. The ballot retains the existing vote request shape or, for tally, the meeting action. Native code checks the current meeting, seat and phase. HWC performs selected-Lobby authorization on these writes and checks the caller's verified crew receipt before console completion.

The relay uses the existing HWC signing interface with a fresh domain-separated origin, DNA, Lobby, agent and nonce transcript. It checks the pinned gateway's local registration and admission state and reads get_authoritative_game_view on a native authority using a function-limited signing grant. Its second allowed read, get_browser_game_state, checks the active meeting and living sender before relaying chat. It subscribes the socket to the confirmed Lobby action and periodically rechecks membership. Native validation binds browser meetings, task completions and ejections to roster evidence. Private operator acceptance is pending. Use the draft PR for interface changes.
