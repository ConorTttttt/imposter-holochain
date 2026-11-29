import { dist, HEARING_RADIUS, WALL_MUFFLE } from "../game/world.js";
import { sabotageVision } from "./sabotage.js";
import type { Point } from "./movement-wire.js";

export type VoicePlayer = { agent: string; name: string; dead: boolean; vented?: boolean };
export type VoiceMapSample = {
  lobby: string;
  players: readonly { agent: string; position: Point | null; inVent: boolean }[];
  occluded(from: Point, to: Point): boolean;
  lightsOut: boolean;
};

function proximity(from: Point, to: Point, range: number, occluded: VoiceMapSample["occluded"]) {
  const fade = Math.max(0, Math.min(1, (range - dist(from.x, from.y, to.x, to.y)) / (range * 0.6)));
  return fade * (occluded(from, to) ? WALL_MUFFLE : 1);
}

export function voiceLevels(phase: "lobby" | "playing" | "meeting" | "ended", self: VoicePlayer,
  players: VoicePlayer[], crewVision: number, impostorVision: number, role: 0 | 1 | null, map: VoiceMapSample | null) {
  const levels = new Map<string, { receive: number; send: boolean }>();
  const lightsOut = Boolean(map?.lightsOut);
  const range = sabotageVision(role === 1 ? impostorVision : crewVision, role, self.dead, lightsOut) ?? HEARING_RADIUS;
  const maxLivingRange = Math.max(sabotageVision(crewVision, 0, false, lightsOut) ?? HEARING_RADIUS,
    sabotageVision(impostorVision, 1, false, lightsOut) ?? HEARING_RADIUS);
  const local = map?.players.find(player => player.agent === self.agent);
  const own = local?.position;
  for (const player of players) {
    if (player.agent === self.agent) continue;
    const group = phase === "lobby" || phase === "ended";
    const remote = map?.players.find(participant => participant.agent === player.agent);
    const other = remote?.position;
    const distanceGain = map && own && other ? proximity(own, other, range, map.occluded) : 0;
    const audible = !self.vented && !player.vented && !local?.inVent && !remote?.inVent;
    const receive = group ? 1 : !audible || player.dead && !self.dead ? 0 :
      phase === "meeting" || player.dead ? 1 : distanceGain;
    // A living sender does not know other players' private roles, so outside
    // meetings use their maximum supported hearing distance. Receiver gain
    // applies their actual role, vision, sabotage state, and shared wall rules.
    const inRange = own && other && dist(own.x, own.y, other.x, other.y) <
      (player.dead ? HEARING_RADIUS : maxLivingRange);
    const send = group || audible && (!self.dead || player.dead) &&
      (phase === "meeting" || self.dead || Boolean(inRange));
    levels.set(player.agent, { receive, send });
  }
  return levels;
}
