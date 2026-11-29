# Authenticated browser proximity voice

The working base is `integration/browser-extended-gameplay` at `9afe05959cf4a735e5da7c64e0337da4bc422405`. It includes the accepted movement and chat implementation from `94b0f7930344dbaab4da8deeb23c1088ba41829b` and the extended sabotage interfaces.

## Design

Use the authenticated movement relay for WebRTC discovery and recipient-specific audio negotiation. Keep the existing origin, installed DNA, native Lobby, HWC agent, gateway admission and membership recheck boundaries. Each signal must belong to a single authenticated Lobby and a current peer connection attempt. RTP media travels through WebRTC.

The desktop implementation in `ui/src/peerkit/voice.ts` uses one audio connection per peer, a deterministic offerer, a shared Web Audio output bus and a separate gain and analyser for each received track. The browser implementation can apply these patterns above the authenticated relay. The desktop PeerKit data channel is the signalling transport for the desktop game.

Lobby voice is the first acceptance milestone. The mixed-browser runner must demonstrate received synthetic audio or increasing media statistics for installed Chromium and Firefox HWC profiles before any acceptance claim.

Changes to the shared relay are proposed on the draft PR for integration review. Phase policy will consume the existing game, map and sabotage state and the native death and vent interfaces as they become available.
