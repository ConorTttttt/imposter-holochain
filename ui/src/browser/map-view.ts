import { clampCamera, inSight, VIEW_H, VIEW_W, ZOOM } from "../game/canvas.js";
import { dist, lineOfSight, MAP_H, MAP_W, USE_RADIUS, VENTS, type Vent, type Wall } from "../game/world.js";
import type { Point } from "./movement-wire.js";

export type MapParticipant = {
  agent: string;
  dead: boolean;
  position: Point | null;
  inVent: boolean;
};

/** Snapshot for in-page consumers. Positions and remote vent flags come from
 * the movement relay, while the selected lobby, phase and deaths are native. */
export type BrowserMapView = {
  lobby: string;
  roleCommit: string | null;
  phase: "lobby" | "playing" | "meeting" | "ended";
  identity: string;
  players: readonly MapParticipant[];
  walls: readonly Wall[];
  closedDoors: readonly Wall[];
  lockdown: { sampledAt: number; nativeNow: number; doors: readonly { room: number; until_ms: number }[] } | null;
  lightsOut: boolean;
  visionRadius: number | null;
  occluded(from: Point, to: Point): boolean;
};

export function mapPointVisible(viewer: Point, target: Point, vision: number | null, walls: Wall[]) {
  const cameraX = clampCamera(viewer.x, VIEW_W, ZOOM, MAP_W);
  const cameraY = clampCamera(viewer.y, VIEW_H, ZOOM, MAP_H);
  return Math.abs(target.x - cameraX) <= VIEW_W / ZOOM / 2 &&
    Math.abs(target.y - cameraY) <= VIEW_H / ZOOM / 2 &&
    inSight(viewer, vision, target.x, target.y, walls);
}

export function mapPlayerVisible(viewer: Point & { dead: boolean }, target: MapParticipant, vision: number | null, walls: Wall[]) {
  return target.position !== null && !target.inVent && (viewer.dead || !target.dead) &&
    mapPointVisible(viewer, target.position, vision, walls);
}

export function mapInteractionReach(viewer: Point, target: Point, vision: number | null, walls: Wall[]) {
  return dist(viewer.x, viewer.y, target.x, target.y) < USE_RADIUS &&
    lineOfSight(viewer.x, viewer.y, target.x, target.y, walls) && mapPointVisible(viewer, target, vision, walls);
}

export function usableVent(self: Point, role: 0 | 1 | null, dead: boolean, vision: number | null, walls: Wall[]) {
  if (role !== 1 || dead) return undefined;
  return VENTS.find((vent) => mapInteractionReach(self, vent, vision, walls));
}

export function linkedVent(from: Vent, destination: number) {
  return from.links.includes(destination) ? VENTS.find((vent) => vent.id === destination) : undefined;
}
