import assert from "node:assert/strict";
import test from "node:test";
import { DOORS, PLAYER_R, ROOMS, VENTS, WALLS, moveWithin, wallsWith } from "../game/world.js";
import { linkedVent, mapInteractionReach, mapPlayerVisible, mapPointVisible, usableVent } from "./map-view.js";
import { validMovementPosition } from "./movement-wire.js";
import { sabotageVision } from "./sabotage.js";

const self = { x: 1200, y: 200, dead: false };
const peer = { agent: "remote", dead: false, position: { x: 1340, y: 200 }, inVent: false };

test("visibility is role- and lights-dependent, camera-clipped, and hides ghosts and vent riders", () => {
  assert.equal(mapPlayerVisible(self, peer, sabotageVision(110, 0, false, false), WALLS), false);
  assert.equal(mapPlayerVisible(self, peer, sabotageVision(250, 1, false, false), WALLS), true);
  assert.equal(mapPlayerVisible(self, peer, sabotageVision(250, 0, false, true), WALLS), false);
  assert.equal(mapPlayerVisible(self, { ...peer, position: { x: 1510, y: 200 } }, null, WALLS), false);
  assert.equal(mapPlayerVisible(self, { ...peer, dead: true }, null, WALLS), false);
  assert.equal(mapPlayerVisible({ ...self, dead: true }, { ...peer, dead: true }, null, WALLS), true);
  assert.equal(mapPlayerVisible({ ...self, dead: true }, { ...peer, inVent: true }, null, WALLS), false);
});

test("native door geometry occludes rendering and interactions until the room reopens", () => {
  const bridge = ROOMS.findIndex(({ name }) => name === "Navigator Bridge");
  const door = DOORS.find(({ room, wall }) => room === bridge && wall.ay === wall.by)!.wall;
  const x = (door.ax + door.bx) / 2;
  const from = { x, y: door.ay - 15 };
  const to = { x, y: door.ay + 15 };
  const closed = wallsWith([bridge]);
  assert.equal(mapPointVisible(from, to, 110, WALLS), true);
  assert.equal(mapPointVisible(from, to, 110, closed), false);
  assert.equal(mapInteractionReach(from, to, null, closed), false);
  assert.equal(mapInteractionReach(from, to, null, WALLS), true);
  assert.equal(mapPointVisible({ ...from, x: door.ax - 25 }, { ...to, x: door.ax - 25 }, 110, WALLS), false);
  const approach = door.ay - PLAYER_R - 1;
  assert.equal(moveWithin(from.x, approach, 0, 3, false, closed).y, approach);
  assert.equal(moveWithin(from.x, approach, 0, 3, true, closed).y, approach + 3);
});

test("maintenance uses the desktop links and allows entry only for a living, verified impostor at a hatch", () => {
  const hatch = VENTS[0];
  assert.equal(usableVent(hatch, 1, false, 110, WALLS), hatch);
  assert.equal(usableVent(hatch, null, false, 110, WALLS), undefined);
  assert.equal(usableVent(hatch, 0, false, 110, WALLS), undefined);
  assert.equal(usableVent(hatch, 1, true, 110, WALLS), undefined);
  assert.equal(usableVent(self, 1, false, 110, WALLS), undefined);
  assert.equal(linkedVent(hatch, 1), VENTS[1]);
  assert.equal(linkedVent(hatch, 2), undefined);
  assert.equal(validMovementPosition([hatch.x, hatch.y]), true);
  assert.equal(validMovementPosition([hatch.x, hatch.y, true]), true);
  assert.equal(validMovementPosition([hatch.x, hatch.y, 1]), false);
});
