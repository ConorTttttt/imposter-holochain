import assert from "node:assert/strict";
import { test } from "node:test";
import { CRISES, DOORS, LIGHTS_PANEL, PLAYER_R, TASK_HOLD_MS, TUNING, moveWithin, wallsWith } from "../game/world.js";
import { mapPointVisible } from "./map-view.js";
import { closedSabotageRooms, nativeSampleTime, nearbySabotageRepair, sabotageAvailability, sabotageVision, type SabotageSnapshot } from "./sabotage.js";

const snapshot: SabotageSnapshot = {
  lobby: "lobby", role_commit: "commit", sampled_at_ms: 1_000,
  lights: "lights", lights_ready_at_ms: 0, comms: null, comms_ready_at_ms: 3_000,
  doors: [{ room: 0, until_ms: 2_500 }], doors_ready_at_ms: 32_500,
  crisis: null, crisis_ready_at_ms: 0, expired_crisis: null,
};

test("lockdown projection and control use the native deadlines", () => {
  assert.deepEqual(closedSabotageRooms(snapshot, 2_499), [0]);
  assert.deepEqual(closedSabotageRooms(snapshot, 2_500), []);
  assert.equal(sabotageAvailability(snapshot, { kind: "comms" }, 1_999), "2s");
  assert.equal(sabotageAvailability(snapshot, { kind: "comms" }, 3_000), "");
  assert.equal(sabotageAvailability(snapshot, { kind: "lights" }, 1_000), "Lights out");
});

test("a late native sample leaves only its remaining time for door occlusion and collision", () => {
  const door = DOORS.find(({ room, wall }) => room === 0 && wall.ay === wall.by)!.wall;
  const from = { x: (door.ax + door.bx) / 2, y: door.ay - PLAYER_R - 1 };
  const to = { ...from, y: door.ay + PLAYER_R + 1 };
  const late = { ...snapshot, sampled_at_ms: 2_450 };
  const walls = (now: number) => wallsWith(closedSabotageRooms(late, nativeSampleTime(2_450n, 800, now)));
  assert.equal(nativeSampleTime(2_450n, 800, 799), 2_450);
  assert.equal(mapPointVisible(from, to, 110, walls(849)), false);
  assert.equal(moveWithin(from.x, from.y, 0, 3, false, walls(849)).y, from.y);
  assert.equal(mapPointVisible(from, to, 110, walls(850)), true);
  assert.equal(moveWithin(from.x, from.y, 0, 3, false, walls(850)).y, from.y + 3);
  const afterExpiry = { ...late, sampled_at_ms: 2_501 };
  assert.deepEqual(closedSabotageRooms(afterExpiry, nativeSampleTime(afterExpiry.sampled_at_ms, 900, 900)), []);
});

test("lights use the desktop vision caps and ghosts retain full vision", () => {
  assert.equal(sabotageVision(0, 0, false, true), TUNING.lightsOutCrewVision);
  assert.equal(sabotageVision(0, 1, false, true), TUNING.lightsOutImpostorVision);
  assert.equal(sabotageVision(50, 1, false, true), 50);
  assert.equal(sabotageVision(900, 0, true, true), null);
  assert.equal(sabotageVision(900, 0, false, false), 900);
});

test("repairs identify the exact reachable native start and panel", () => {
  const self = { x: LIGHTS_PANEL.x - 20, y: LIGHTS_PANEL.y };
  const local = nearbySabotageRepair(snapshot, self, [], 1_000);
  assert.equal(local?.start, snapshot.lights);
  assert.equal(local?.panel, 0);
  assert.equal(nearbySabotageRepair(snapshot, self, [
    { ax: self.x + 10, ay: self.y - 10, bx: self.x + 10, by: self.y + 10 },
  ], 1_000), undefined);
  const change: SabotageSnapshot = {
    ...snapshot, crisis: { start: "reactor", kind: "reactor", ends_at_ms: 5_000, panels: [true, false] },
  };
  const panel = CRISES.reactor.panels[0];
  assert.equal(nearbySabotageRepair(change, panel, [], 1_000)?.reactor, true);
  assert.equal(nearbySabotageRepair(change, panel, [], 5_000), undefined);
  assert.equal(TASK_HOLD_MS, 2_500);
});
