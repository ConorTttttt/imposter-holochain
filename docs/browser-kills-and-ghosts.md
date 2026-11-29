# Browser kills, body reports and ghosts

A living impostor with a verified role can use **Kill** or press **Q** on the ship map. The button selects the nearest living target in range with an unobstructed line of sight. It displays the remaining native cooldown and waits for native confirmation. Closed doors and walls use the same map geometry as movement and repair reach.

A living player next to a body can use **Report body** to open a meeting. The request cites the public death action. The host opens one native meeting for the body. Opening that meeting clears the bodies and cancels a critical crisis if the report reached native state before its deadline. Emergency meetings remain blocked during a critical crisis.

Death or ejection changes the player's native life state. Ghosts move through walls and doors and can finish crewmate tasks. They cannot vote, report bodies, call emergency meetings, or repair sabotage. Dead impostors retain sabotage in a round that is still playing. Rendering and voice consumers can read the exact Lobby's `get_browser_game_state(lobby).players[].dead` or `get_authoritative_game_view(...).seats[].dead`. Final ghost visuals and voice policy are integration work for Agents 4 and 5.

## Build and verification

This branch uses the accepted HWC, game and gateway recipe pins through `integration/browser-extended-gameplay`. The browser build applies `native-death.patch` after the repeatable, unified, sabotage and four-player overlays. The acceptance gateway builds the same restricted router with the kill operation enabled. The disposable fixture grants `game_kill_request` to guests. See the [authorization contract](browser-kill-authorization-contract.md) for the wire format and trust limits.

| Check | Evidence |
| --- | --- |
| Native build and local checks | Patched zomes compile for Wasm. Native zome and core unit tests, web type checking and Chromium HWC build are checked locally. |
| Security regressions | Tests exercise the real HPKE/Ed25519 framing, scope changes, operation substitution, expiry, forged signatures, and the receiver's persistent replay ledger. The restart test reconstructs the HWC runtime after a simulated native commit and lost response. |
| Genuine multiplayer | The `kills` mixed-browser suite uses three Chromium profiles and one Firefox profile with distinct Lair identities, real HWC extensions and native authorities. It exercises three-seat guest kills and parity, round isolation, and a four-seat kill with lights and doors, ghost tasks, crisis cancellation by report, duplicate-report rejection, and ejection. Scenario A passed through the real guest Kill button, one native death visible to all three browsers, and native parity. The same run verified a fresh four-player Lobby and revocation before the combined gameplay stage stopped. Four-player kill, body-report, and ghost acceptance remain open. [Three-player acceptance and four-player trace](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46263793358/job/141349498910) |
| Remaining acceptance | A genuine extension restart after a native commit and before return has separate verification needs. The simulated restart test covers the protected receiver and persistent ledger. Hosted fixture evidence is required before release. |

The accepted mixed-browser sabotage run is the transport reference. It covers native crisis expiry separately from the kill fixture's crisis cancellation. [Sabotage acceptance](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46197867304)
