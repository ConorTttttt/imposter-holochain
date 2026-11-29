# Browser map mechanics

The hosted browser map uses the desktop ship geometry, hatch network, console coordinates, airlock cycle, and canvas rendering. The feature branch starts from the extended browser integration and includes Agent 2’s published native death and report work. [Draft PR #17](https://github.com/ConorTttttt/imposter-holochain/pull/17)

## Gameplay

- Fog of war uses the desktop camera, range and wall checks. Active lights and timed door closures come from the selected round’s native sabotage projection. The canvas, player names, visible-player list and minimap share the same remote-player filter. Console interactions also require reach and a clear line of sight.
- The responsive minimap draws rooms and corridors, the camera viewport, the local player, visible peers, published task consoles, the emergency button and active sabotage locations. Communications disruption removes task markers.
- Living impostors can enter or leave a nearby hatch with **F** or the Maintenance button. While underground they can select connected hatches and are hidden from other map views and cameras. Meetings and death clear occupancy. A new lobby or page load begins at the native seat’s spawn.
- Native `players[].dead` controls ghost rendering and movement after kills and ejections. Ghosts retain full vision and can cross walls and shut doors. Living players cannot see ghosts. Ghost crew can still do tasks.
- Medical Bay vitals show life and connection status, plus public role reveals. The Security console reuses the desktop camera renderer. Cameras see living, unvented players in range with a clear line of sight. The airlock runs locally with the desktop seal cycle. Hatch use, airlock closure, scan and task completion reuse desktop sound effects.

## Medbay self-reveal

The player starts the Medical Scan at its published task console and selects **Confirm public scan**. The hosted page sends the selected Lobby and RoleCommit with consent. HWC checks the authorized top-level origin, installed cell, live gateway lease, native selection and exact commitment. It derives the caller’s seat from the native roster. The host uses its existing own-seat opening operation. A guest uses the opening received and verified through the existing encrypted role delivery. The guest opening stays in extension memory for the active lease. The existing role delivery flow restores it as needed after a refresh or extension restart.

Only a verified crew opening is submitted. The private native call validates the opening against the current round and creates or reuses a self-authored `RoleReveal`. The browser task completion references that reveal. Other participants validate the reveal, its author and seat, and the task reference through native integrity rules. The public roster displays the resulting verification. Impostors can play the same scan locally for cover. The page receives only the request result. The opening becomes public in the native entry after consent.

## Map interface for voice

`mountBrowserMap().snapshot()` returns `BrowserMapView` from `ui/src/browser/map-view.ts`. It includes the selected native Lobby and known RoleCommit, phase, local identity, and each participant’s latest position, native death state, and reported vent occupancy. It also includes active walls, closed doorways, local visibility radius, and `occluded(from, to)` for geometry-only checks. A missing position means the relay has no current sample. Non-playing phases publish the native roster with empty positions. The map updates the view each frame while active. Use the Lobby and phase to scope voice policy. A `null` vision radius means unrestricted visual range.

## Authority and limits

Visual fog of war does not prevent modified clients from inspecting coordinates already distributed over the movement relay. The relay authenticates the sender and checks round membership. Coordinates and the vent flag are sender-reported. The official client gates vent entry on the HWC-verified role, life state, hatch range and open map phase. The relay does not independently enforce occupancy, vent transitions, or collision. A movement-authority change would be needed to enforce those rules against modified clients. The feature uses the existing movement and role transports.

Medbay’s UI requires a trusted confirmation click. HWC trusts the authorized top-level page to convey consent and derives the opening and seat independently of the page payload. Native validation enforces self-authorship and the Merkle opening. A consent bit does not independently attest to a human gesture outside the official UI.

## Verification

- The TypeScript suite covers role and lights visibility, wall and door occlusion, reach, hatch links, invalid entry, relay frames, and airlock geometry.
- `ci/alpha-operator/browser-map-fixture.mjs` exercises the bundled map in Chromium and Firefox with explicit role, sabotage, death and movement fixtures. It covers canvas and minimap markers, visible labels, hatch entry and hops, meeting exit, death, reload, room stations, and narrow viewports.
- The native release overlays compile for `wasm32-unknown-unknown`. The Medbay Rust test checks a genuine opening, a forged opening, a prior root, a stale Lobby and RoleCommit, another author’s seat and the impostor role. The Chromium and Firefox HWC packages were built against the pinned extension source.
- The installed mixed-browser workflow’s `map` suite exercises public disclosure through HWC and independent Lobby reads, rejected requests, and the Maintenance Network through a native meeting. The existing `sabotage` and `kills` suites cover full-stack regressions. The local fixture establishes browser presentation and interaction. Full installed acceptance requires a completed [feature branch workflow run](https://github.com/ConorTttttt/imposter-holochain/actions/workflows/mixed-browser-acceptance.yml?query=branch%3Afeature%2Fbrowser-map-mechanics).

The integration depends on Agent 2’s death projection, release overlays and the restricted gateway in the extended browser baseline. The native Medbay overlay changes the browser DNA build. Install the newly packaged hApp and matching HWC extensions together for acceptance.

### Acceptance evidence

- Chromium 156 and Firefox 159 passed the rendering and interaction fixture, including narrow viewports, ghost-to-ghost visibility, hatch transitions, wall occlusion, minimap visibility and the Medbay confirmation prompt. UI typecheck and 72 UI tests passed. The native suite passed 37 tests, and the WebAssembly compile check passed.
- Installed Chromium and Firefox HWC verified the Medbay scan on gameplay commit `e20b4cf9a688af94f18193f0cbc9ba09b9760b9f`. Two native authorities and distinct Lair identities served the same hApp. The fixture observed a clean roster before consent, rejected the wrong role, forged caller input and stale commitment, then confirmed exactly one public crew reveal from both engines. The scan completed the crew task and the public proof survived refresh. The same run verified that a native meeting cleared Maintenance Network occupancy. [Installed Medbay and vent run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46277110151/job/141391118859) · [Stage evidence](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46277110151/artifacts/15317082140)
- The combined four-seat run on `bf9023c60b50c12b78dcf602d36d0d16f6914e69` passed a native kill with lights cut and lockdown active, ghost movement and task completion, crisis cancellation by body report, ejection and next-round isolation. [Combined multiplayer run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46275744930/job/141386775434)
- The earlier installed sabotage run passed dual-browser lights visibility, lockdown collision and automatic reopening. The follow-up run passed dual-browser lights and failed at the timed lockdown stage. Both local browser fixtures and the geometry test passed the door checks. [Passing sabotage run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46275744930/job/141386775411) · [Follow-up sabotage run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46277110151/job/141391118869)
