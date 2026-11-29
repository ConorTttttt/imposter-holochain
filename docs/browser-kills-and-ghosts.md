# Browser kills, body reports and ghosts

A living impostor with a verified role can use **Kill** or press **Q** on the ship map. The button selects the nearest living target in range with an unobstructed line of sight. It displays the remaining native cooldown and waits for native confirmation. Closed doors and walls use the same map geometry as movement and repair reach.

A living player next to a body can use **Report body** to open a meeting. The request cites the public death action. The host opens one native meeting for the body. Opening that meeting clears the bodies and cancels a critical crisis if the report reached native state before its deadline. Emergency meetings remain blocked during a critical crisis.

Death or ejection changes the player's native life state. Ghosts move through walls and doors and can finish crewmate tasks. They cannot vote, report bodies, call emergency meetings, or repair sabotage. Dead impostors retain sabotage in a round that is still playing. Rendering and voice consumers can read the exact Lobby's `get_browser_game_state(lobby).players[].dead` or `get_authoritative_game_view(...).seats[].dead`. Final ghost visuals and voice policy are integration work for Agents 4 and 5.

## Build and verification

This branch uses the accepted HWC, game and gateway recipe pins through `integration/browser-extended-gameplay`. The browser build applies `native-death.patch` after the repeatable, unified, sabotage and four-player overlays. The acceptance gateway builds the same restricted router with the kill operation enabled. The disposable fixture grants `game_kill_request` to guests. See the [authorization contract](browser-kill-authorization-contract.md) for the wire format and trust limits.

| Check | Evidence |
| --- | --- |
| Native build and local checks | Patched Wasm zomes compile. All 36 native zome and core tests, 69 UI tests, web type checking and both HWC builds passed. |
| Security regressions | Tests exercise HPKE and Ed25519 framing, scope changes, operation substitution, expiry, forged signatures, and the persistent replay ledger. The restart regression simulates a committed native operation followed by a lost response and reconstructs the HWC runtime over the same ledger. A physical extension restart at that boundary remains unverified. |
| A. Three-seat parity | A guest received a verified encrypted impostor role, approached a crewmate, and used the Kill button. All three Chromium and Firefox profiles observed the native death and the same impostor victory through parity. |
| B. Four-seat play | Four distinct identities observed one native death and continued playing. The victim moved through a wall and completed a native crew task as a ghost. A living guest reported the body. All four saw the same meeting and cleared body. A repeated report was denied. All four saw the same crew victory after ejecting the impostor. |
| C. Next Lobby | The next Lobby had a fresh commitment, all seats alive and no old bodies. The previous round retained its native result. The current impostor's attempt to use the previous round scope was denied. |
| D. Combined play | The four-seat kill took place with lights sabotaged and a native lockdown active. A later living-player body report interrupted Life Support before expiry. The fixture also denied a kill request from a revoked active session. |

The genuine Chromium and Firefox kill suite passed on `4614fe7c9d034525ae3d5450804868eaeda5b38e` with independent Lair identities, installed HWC extensions and two native Holochain authorities. [Hosted kill-suite evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264961651/job/141353136216)

The accepted mixed-browser sabotage run is the transport reference. It covers native crisis expiry separately from the kill fixture's crisis cancellation. [Sabotage acceptance](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46197867304)
