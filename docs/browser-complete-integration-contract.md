# Complete browser integration contract

The authoritative integration ref is `integration/browser-complete-gameplay`. For any tested or packaged candidate, use the immutable commit recorded in that candidate's `release-manifest.json`, and require the same commit in the same-run acceptance evidence. The hardened starting point is `30e10d7c027f770a8e6af39df4055aa58b3a1922`. It already includes the unified and extended baselines and the accepted native death executor. The later validation tip `c5a96e001e1fbe0bcc6a63f27065921727dae46f` is reconciled into this branch. Its door timing and rendered Lobby checks are included, and the complete release uses one gateway pin and packaging verifier.

| Reviewed input | Revision |
| --- | --- |
| Unified browser | `94b0f7930344dbaab4da8deeb23c1088ba41829b` |
| Extended gameplay | `9afe05959cf4a735e5da7c64e0337da4bc422405` |
| Hardened gateway and native validation | `30e10d7c027f770a8e6af39df4055aa58b3a1922` |
| Sabotage evidence and build provenance | `c3641c4de0a8a8704c2f18aa8dc3524ad4e8612f` |
| Kills and ghosts | `8f841cabf58c6721c51908f3dc66436fae96b5e0` |
| Map and Medbay | `22ef370090c401e9f8ef8fe05816349ffed0e626` |
| Voice code | `b2f8ce667ce8e0411d191a6d5ee8644184a7bb17` |
| Voice evidence | `aa27011ac64a446201be4872be22bf8d070f42fd` |
| Native build input and HWC input | `0f7b17592e682a7b7d77e9346528cba69a096cdc` and `0c391226e78769d44ccb4661881ed8998b15f903` |

The map branch includes the kill branch. Integration takes the map-specific commits, rebases Medbay onto the hardened native task path, and preserves the hardened base's native record ordering, crisis gating and signature-bound gameplay reservations. The role verifier uses the branch's Holochain 0.7.0, HDK 0.7.0 and HDI 0.8.0 pins. Browser builds use Node 22.22.0.

## Lobby and RoleCommit

A human-readable code resolves a Lobby action for joining. Each read and write uses the action of the exact Lobby in the installed DNA. An authenticated Lair identity selects one Lobby at a time in the installed HWC. Match the native RoleCommit action to the Lobby, roster, recipient and seat before accepting an opening. The role proof is verified against the native Merkle root. Guest HPKE delivery uses the recipient's registered key epoch and a durable replay reservation. Typed kill and sabotage ingress also rechecks the selected Lobby, commitment, current key and expiration immediately before native execution.

Movement, chat and voice use a signed, single-use challenge scoped to origin, DNA, Lobby and agent. Voice uses its own domain-separated transcript. The relay checks live gateway admission and exact native seats on connection and periodically thereafter. Chat further checks the native living sender and lobby or meeting channel. The gateway only routes the explicitly typed operations to the admitted recipient in the same registered DNA. Public browser calls remain restricted according to the installed HWC policy.

## Native ordering, deaths and reports

The sabotage projection deduplicates native evidence and replayable events, then sorts by native action timestamp and action hash. It advances effective deadlines before each event. A native death releases that player's active Reactor hold and prevents future repairs. An eligible meeting cancels an active crisis. An elapsed crisis remains expired. Doors follow their own native deadlines. A GameResult ends play.

`request_browser_kill` takes the round tuple and typed kill intent. The host executor writes native death evidence and recovers the existing evidence for an exact retry. Death state and body coordinates come from `get_browser_game_state(lobby)`. `report_browser_body` accepts the exact Lobby, RoleCommit and death action. The host serializes body consumption and meeting progression. Ballots retain their existing native shape inside the exact Lobby and meeting wrapper. Terminal task, parity or elimination evidence takes precedence when finalizing a result, followed by elapsed crisis evidence and eligible report progression. Historical reads use their original Lobby action and return that round's result. Once a result exists, query the exact RoleCommit with `get_authoritative_game_view`. The transient sabotage snapshot is absent in ended rounds.

Medbay publishes the consenting author's own crew proof for the exact commitment and links it to the task completion. Native validation checks author, seat, role, proof and task scope. The merged console path checks for an expired crisis before publishing the public opening. Browser ejection reveals require the host's matching ejection action.

## Map, sabotage and voice

The browser renders the native `browser_sabotage` view for the selected Lobby and commitment. It includes sample time, readiness timestamps, active start IDs, crisis deadlines, expiry and door deadlines. The renderer projects those deadlines from native time using a monotonic local clock and builds the wall geometry used by movement, interaction checks and voice.

`BrowserMapView` exposes Lobby, RoleCommit, phase, local identity, native death state, movement samples, client-reported vent occupancy, effective walls, closed doors, lights and occlusion. Voice accepts a live sample only when its Lobby, identity, phase and commitment match the current native selection. In play, proximity uses that sample's positions and wall attenuation. Living listeners never receive ghost playback in play or meetings. Vent occupancy suppresses proximity audio. Lobby and post-game channels use group voice. Selecting a different Lobby closes and clears WebRTC state and requires fresh consent.

## Gateway and source ownership

The gateway is Holo-Host/h2hc-linker at `cab242d32c988fe5e4e9fd06ebc82ed043541aa2`, patched to tree `1d51b4dcecbcbf580d1c220f1b383fa3479c41d5` with overlay SHA-256 `2b8f95aec48f9affbeddc8ed12954051a6de446394c2a7ea2821f2767b9dcf11`. The pinned artifact is `15311312957` from run `46264168762`. Its executable SHA-256 is `529c7514401d82d2c67e288636f3ac656e28a18d447fe2c78c8f03b218177e5f`. [Gateway source and build recipe](browser-gameplay-gateway-release.md)

Agent 1 owns the integration branch and coordinates changes to native overlays, installed HWC runtime, workflow and release scripts. Agent 2 owns focused death, body and restart proposals. Agent 3 owns focused sabotage acceptance proposals. Agent 4 owns the combined installed-browser scenario. Agent 5 owns release verification and operator packaging proposals. Shared native overlays, HWC runtime and release scripts require review against the current integration head before applying concurrent changes.

## Acceptance and remaining limitations

The matrix runs unified, four-player, sabotage, kills, map and Medbay, three-player direct voice, four-player forced TURN, and combined live play against one source revision and the pinned gateway artifact. Companion checks cover cryptographic authorization, replay and revocation, installed browser persistence, native event ordering, packaging and checksums. Each disposable fixture uses fresh identities and a host-bound DNA. Final acceptance requires the release evidence job to verify every report against its corresponding manifest. Private Ubuntu acceptance has its own evidence.

The fixtures require blocked movement before the native lockdown deadline, crossing after reopening, exact selection of the fresh round, the unchanged historical result from each seated authority, and recovery of native death and result evidence after a physical browser restart. The first complete run passed live combined play and both voice routes. Isolated fixture failures identified the Lobby code-index propagation race and a restart check that attempted to read the transient sabotage projection after the terminal result. [Initial integration run](https://github.com/ConorTttttt/imposter-holochain/actions/runs/46306757025)

The host mediates concealed impostor authorization and must remain available for role delivery, typed requests and host-only progression. Movement and physical proximity are client-authoritative. Vent occupancy is client-reported. DHT convergence affects visibility and deadline observations. Revocation may arrive after an in-flight request passed admission. A modified client can change its local voice and visibility behavior.

## Consolidation after acceptance

Freeze the accepted revision and its artifacts. Review the browser-specific native overlays against main's zomes in application order and move accepted code into maintained coordinator and integrity modules only after reviewing the resulting DNA identity change. Keep the historical overlay build available until that replacement reproduces the acceptance matrix.

Compare the standalone browser page and controllers with the desktop UI to identify duplicate task, visibility and meeting logic. Move shared logic only after both entry points have parity tests. Maintain the HWC executor, restricted routing and gateway changes as separately reviewed upstream proposals. Keep release fixtures and bootstrap overlays anchored to exact upstream pins until replacements are available. Open a consolidation PR after private operator acceptance and obtain explicit operator approval before merging into main.
