import assert from "node:assert/strict";
import { test } from "node:test";
import { lineOfSight, WALL_MUFFLE, type Wall } from "../game/world.js";
import type { BrowserMapView } from "./map-view.js";
import { voiceLevels } from "./voice-policy.js";

test("voice uses shared geometry, sabotage vision and phase-specific sender rules", () => {
  const crew = { agent: "crew", name: "Crew", dead: false };
  const ghost = { agent: "ghost", name: "Ghost", dead: true };
  const other = { agent: "other", name: "Other", dead: false };
  let walls: Wall[] = [];
  const nearCrew = { agent: "other", dead: false, position: { x: 100, y: 0 }, inVent: false };
  const map: BrowserMapView = { lobby: "round", roleCommit: "commit", identity: crew.agent,
    phase: "playing", walls, closedDoors: [], lockdown: null, visionRadius: 240, lightsOut: false,
    occluded: (from, to) => !lineOfSight(from.x, from.y, to.x, to.y, walls),
    players: [{ agent: "crew", dead: false, position: { x: 0, y: 0 }, inVent: false },
      nearCrew] };
  const measure = (phase: "lobby" | "playing" | "meeting" | "ended", self = crew, player = other) =>
    voiceLevels(phase, self, [player], 240, 330, map).get(player.agent);
  const clear = measure("playing")!.receive;
  assert(clear > 0 && clear < 1);
  walls = [{ ax: 50, bx: 50, ay: -10, by: 10 }];
  assert.equal(measure("playing")!.receive, clear * WALL_MUFFLE);
  map.lightsOut = true;
  map.visionRadius = 80;
  assert.equal(measure("playing")!.receive, 0);
  assert.deepEqual(measure("meeting", ghost, crew), { receive: 1, send: false });
  assert.deepEqual(measure("meeting", crew, ghost), { receive: 0, send: true });
  assert.deepEqual(measure("meeting", ghost, { ...other, dead: true }), { receive: 1, send: true });
  assert.deepEqual(voiceLevels("playing", crew, [other], 240, 330, null).get(other.agent), { receive: 0, send: false });
  map.players = [map.players[0], { ...nearCrew, position: null }];
  assert.deepEqual(measure("playing"), { receive: 0, send: false });
  map.players = [map.players[0], nearCrew];
  nearCrew.inVent = true;
  assert.deepEqual(measure("playing", crew, other), { receive: 0, send: false });
  assert.deepEqual(measure("lobby", crew, ghost), { receive: 1, send: true });
  assert.deepEqual(measure("ended", crew, ghost), { receive: 1, send: true });
});
