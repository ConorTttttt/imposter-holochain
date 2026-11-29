# Browser sabotage

When the private role is verified, an impostor can open **Sabotage** with the button or **Shift+S** on the ship map. Select lights, communications, a room lockdown or a critical crisis. Each control displays its own availability or remaining cooldown. The ship shows shared crisis warnings and a countdown. Near an active repair panel, hold **E** or hold the repair button. Moving or leaving the console interrupts the hold.

| Sabotage | Browser behavior |
| --- | --- |
| Lights | Uses the desktop crewmate and impostor vision caps. Hold the Electrical Systems panel to restore it. |
| Communications | Hides task markers, the task list and the native task counter while it is down. Hold the Communications Array panel to restore them. |
| Room lockdown | Closes the selected room's existing doors for 10 seconds. The same native door state drives collision and rendering. Door cooldown is 30 seconds after reopening. Living players follow door collision and ghosts retain the desktop movement rules. |
| Reactor Emergency | Two distinct living players hold separate Reactor Core consoles within the desktop overlap window. Time limit is 45 seconds. |
| Life Support | Repair both Life Support and Security & Network terminals. Time limit is 45 seconds. |
| Navigation Drift | Repair all three Forward-zone terminals. Time limit is 60 seconds. |

Lights, communications and crises reuse the desktop 30-second cooldown. Ordinary repairs reuse the 2.5-second hold. The native reactor rule uses the same 1.5-second overlap window. Emergency meetings are blocked while a critical crisis is active. The native projection ends a crisis when a qualifying meeting opens before the deadline. Browser body reporting and authoritative death evidence are being coordinated with the kill feature. The existing desktop paths and timings remain available in the desktop game.

## Build and acceptance

The changes began at gameplay donor `88632f15a76491706b261c238c65e8c4ea3cf89f` and use unified integration `31f52d6b10c8c51f08ecb5e42d55157afb832629`. The game and HWC pins are `0f7b17592e682a7b7d77e9346528cba69a096cdc` and `0c391226e78769d44ccb4661881ed8998b15f903`. The stock gateway artifact remains `14428255589`, source `9f5eb04b5be12e3e9e7fcc304bd905da1449ade9`, recipe `293563649f7fd18a6bc2e0d1426c31132bf2b8c7`, checksum in `release/browser-alpha/pins.json`.

The disposable fixture uses the separately built gameplay candidate and loads installed Chromium and Firefox extensions, the exact packaged hApp, distinct authenticated identities and two Holochain authorities. It checks guest role activation, wrong identities and scopes, revocation, visibility, communications, collision and reopening, emergency denial, expiry and a second Lobby. The successful original run exercised the Communications Array keyboard hold and used direct installed-extension calls for other native panel repairs. [Accepted run 46197867304](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46197867304)

The expanded fixture passed with real movement keys and repair holds at Electrical Systems, Communications Array, both Reactor consoles, both Life Support terminals and all three Navigation Drift terminals. Separate direct installed-extension assertions covered wrong identities, invalid panels and duplicate repairs. The combined run passed the same sabotage suite and verified that a player killed during Navigation Drift becomes a ghost, cannot repair, and leaves a body that a living player can report to end the crisis and open one native meeting. [Hardened sabotage run 46242311940](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46242311940) · [Combined run 46264168762](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46264168762)

Movement and local console reach follow the desktop client model. Native repair evidence validates author, phase, console number and start ancestry. It does not prove physical position. Participant clocks and DHT propagation can affect the apparent overlap of reactor holds and whether a timely fix is visible before the host finalizes an expiry. Integrity can verify expiry arithmetic and referenced evidence, but cannot prove the absence of undiscovered repairs. A host that leaves before expiry must reconnect to finalize the round. The browser displays a pending result until it receives a native one.

The stock release package still verifies against the role-only gateway pin. Guest activation requires the gameplay gateway candidate and its separate admission capability. The build and isolated operator migration are documented with the candidate. [Gateway release](browser-gameplay-gateway-release.md) · [Wire and authorization contract](browser-sabotage-contract.md)
