import { CAMS_H, CAMS_W, draw, drawCameras, VIEW_H, VIEW_W, type CanvasView } from "../game/canvas.js";
import { killRadius } from "../game/settings.js";
import { colorHex } from "../game/colors.js";
import {
  airlockStep, airlockWalls, dist, DOORS, EMERGENCY, lineOfSight, moveWithin, roomAt, SECURITY_CONSOLE, spawnFor, VITALS,
  WALK_SPEED, wallsWith, WALLS,
  type Airlock, type Vent,
} from "../game/world.js";
import { BrowserMovement, type SignMovement } from "./movement.js";
import { linkedVent, mapInteractionReach, mapPlayerVisible, usableVent, type BrowserMapView, type MapParticipant } from "./map-view.js";
import { Sounds, type Sfx } from "../game/sound.js";
import type { Point } from "./movement-wire.js";
import { browserAssignments, mountBrowserTasks } from "./tasks.js";
import type { CallMeeting } from "./meetings.js";
import { closedSabotageRooms, mountBrowserSabotage, sabotageVision, type SabotageBinding } from "./sabotage.js";

type Player = {
  key: unknown;
  name: string;
  seat: number | null;
  color: number;
  dead: boolean;
  role?: 0 | 1 | null;
};

type State = {
  code: string | null;
  phase: "lobby" | "playing" | "meeting" | "ended";
  my_seat: number | null;
  players: Player[];
  tasks: { id: number }[];
  my_tasks_done: number[];
  tasks_done: number;
  task_target: number;
  player_count: number;
  impostor_count: number;
  bodies: { key: unknown; at: Point | null; death?: unknown }[];
  kill_ready_at: number | null;
  emergency_ready_at: number | null;
  emergencies_left: number;
  settings: { player_speed: number; kill_distance: number; crew_vision?: number; impostor_vision?: number };
};

type KillTarget = { victim_seat: number; x: number; y: number };

type MapUpdate = {
  authenticated: boolean;
  paused?: boolean;
  state: State | null;
  dna?: string;
  lobby?: string;
  roleCommit?: string | null;
  sabotage?: SabotageBinding;
  identity: string | null;
  sign?: SignMovement;
  role: 0 | 1 | null;
  submit?: (id: number) => Promise<void>;
  submitScan?: () => Promise<void>;
  callMeeting?: CallMeeting;
  requestKill?: (target: KillTarget) => Promise<unknown>;
  toBytes: (value: unknown) => Uint8Array;
  hash: (value: unknown) => string;
};

const MOVEMENT_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright"]);

export function mountBrowserMap(onViewChange?: (sample: BrowserMapView | null) => void) {
  const panel = document.querySelector<HTMLElement>("#gameplay-map")!;
  const canvas = panel.querySelector("canvas")!;
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  const ctx = canvas.getContext("2d");
  const status = panel.querySelector<HTMLElement>("#movement-status")!;
  const location = panel.querySelector<HTMLElement>("#ship-location")!;
  const roster = panel.querySelector<HTMLOListElement>("#movement-players")!;
  const sabotage = mountBrowserSabotage(panel, canvas);
  const tasks = mountBrowserTasks(panel, canvas, () => sabotage.canRepair, (scan) => playSound(scan ? "scan" : "task"));
  const emergency = panel.querySelector<HTMLButtonElement>("#call-emergency")!;
  const kill = panel.querySelector<HTMLButtonElement>("#kill-player")!;
  const killStatus = panel.querySelector<HTMLElement>("#kill-status")!;
  const report = panel.querySelector<HTMLButtonElement>("#report-body")!;
  const meetingStatus = panel.querySelector<HTMLElement>("#map-meeting-status")!;
  const keys = new Set<string>();
  let state: State | null = null;
  let self: Point = spawnFor(null);
  let identity: string | null = null;
  let scope: string | null = null;
  let lastViewSample = -Infinity;
  let movement: BrowserMovement | null = null;
  let players: (Omit<Player, "key"> & { agent: string })[] = [];
  const ventButton = panel.querySelector<HTMLButtonElement>("#use-vent")!;
  const ventLinks = panel.querySelector<HTMLElement>("#vent-links")!;
  const vitals = panel.querySelector<HTMLButtonElement>("#open-vitals")!;
  const cameras = panel.querySelector<HTMLButtonElement>("#open-cameras")!;
  const station = panel.querySelector<HTMLDialogElement>("#map-station")!;
  const stationTitle = station.querySelector("h3")!;
  const vitalsList = station.querySelector("ul")!;
  const cameraCanvas = station.querySelector("canvas")!;
  const cameraContext = cameraCanvas.getContext("2d");
  cameraCanvas.width = CAMS_W;
  cameraCanvas.height = CAMS_H;
  let vitalsLabel = "";
  let lastDead = false;
  let vent: Vent | undefined;
  let nearVent: Vent | undefined;
  let renderedVent: Vent | undefined;
  let sounds: Sounds | undefined;
  let view: BrowserMapView | null = null;
  let assigned: number[] = [];
  let selectedSabotage: SabotageBinding | null = null;
  let verifiedRole: 0 | 1 | null = null;
  const peers = new Set<string>();
  let airlock: Airlock = { phase: "idle" };
  let previous = 0;
  let rosterLabel = "";
  let frame = 0;
  let atEmergency = false;
  let killTarget: (KillTarget & { name: string }) | null = null;
  let pendingKill: { seat: number; sentAt: number } | null = null;
  let sendKill: MapUpdate["requestKill"];
  let reportTarget: Uint8Array | null = null;
  let contactMeeting: CallMeeting | undefined;
  let bodies: (Point & { name: string; color: string; death: Uint8Array })[] = [];
  let meetingPending = false;

  function playSound(effect: Sfx) {
    sounds?.play(effect);
  }
  function enableSound() {
    if (!sounds && typeof AudioContext === "function") sounds = new Sounds();
  }
  panel.addEventListener("pointerdown", enableSound, { once: true });
  panel.addEventListener("keydown", enableSound, { once: true });

  function openStation(kind: "vitals" | "cameras") {
    if (!state || station.open || vent || tasks.active || sabotage.active) return;
    if ((kind === "vitals" ? vitals : cameras).disabled) return;
    stationTitle.textContent = kind === "vitals" ? "Medical Bay vitals" : "Security cameras";
    vitalsList.hidden = kind !== "vitals";
    cameraCanvas.hidden = kind !== "cameras";
    vitalsList.replaceChildren();
    cameraContext?.clearRect(0, 0, CAMS_W, CAMS_H);
    vitalsLabel = "";
    keys.clear();
    station.showModal();
  }

  vitals.addEventListener("click", () => openStation("vitals"));
  cameras.addEventListener("click", () => openStation("cameras"));
  station.addEventListener("close", () => {
    if (state && !panel.hidden) canvas.focus({ preventScroll: true });
  });

  function changeVent(next?: Vent, play = true) {
    vent = next;
    lastViewSample = -Infinity;
    if (next) {
      self = { x: next.x, y: next.y };
      airlock = { phase: "idle" };
    }
    keys.clear();
    nearVent = undefined;
    if (play) playSound("vent");
  }

  function useVent() {
    if (ventButton.disabled || !state || verifiedRole !== 1) return;
    if (vent) changeVent();
    else if (nearVent) changeVent(nearVent);
    canvas.focus({ preventScroll: true });
  }

  ventButton.addEventListener("click", useVent);
  ventLinks.addEventListener("click", (event) => {
    if (!vent || verifiedRole !== 1 || !(event.target instanceof HTMLButtonElement)) return;
    const next = linkedVent(vent, Number(event.target.dataset.vent));
    if (next) {
      changeVent(next);
      canvas.focus({ preventScroll: true });
    }
  });

  canvas.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (key === "f" && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (!ventButton.hidden && !ventButton.disabled) { event.preventDefault(); useVent(); }
      return;
    }
    if (key === "q" && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (!kill.hidden && !kill.disabled) { event.preventDefault(); kill.click(); }
      return;
    }
    if (!MOVEMENT_KEYS.has(key) || key === "s" && event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    keys.add(key);
  });
  window.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
  canvas.addEventListener("blur", () => keys.clear());
  window.addEventListener("blur", () => keys.clear());
  window.addEventListener("pagehide", () => movement?.stop());

  emergency.addEventListener("click", () => {
    if (state && !vent && atEmergency && !emergency.disabled) void openMeeting("press_emergency", null);
  });
  kill.addEventListener("click", async () => {
    if (!state || vent || !killTarget || kill.disabled || !sendKill) return;
    const updateScope = scope;
    const { victim_seat, x, y } = killTarget;
    const pending = { seat: victim_seat, sentAt: performance.now() };
    pendingKill = pending;
    kill.disabled = true;
    killStatus.textContent = "Waiting for the host to confirm the kill…";
    try {
      await sendKill({ victim_seat, x, y });
    } catch {
      if (scope === updateScope && pendingKill === pending) {
        pendingKill = null;
        killStatus.textContent = "Kill unavailable. Check range, cooldown and connection.";
      }
    }
  });
  report.addEventListener("click", () => {
    if (state && !vent && reportTarget && !report.disabled) void openMeeting("report_body", { death: reportTarget });
  });

  async function openMeeting(action: "press_emergency" | "report_body", payload: unknown) {
    if (!contactMeeting || meetingPending) return;
    const updateScope = scope;
    meetingPending = true;
    meetingStatus.textContent = "";
    try {
      await contactMeeting(action, payload);
    } catch {
      if (scope === updateScope) meetingStatus.textContent = "Meeting unavailable. Check the round state and try again.";
    } finally {
      if (scope === updateScope) meetingPending = false;
    }
  }

  function tick(now: number) {
    frame = 0;
    if (!state || !ctx || panel.hidden) return;
    frame = requestAnimationFrame(tick);
    const elapsed = Math.min(Math.max(0, now - previous), 50);
    previous = now;
    const wallTime = Date.now();
    const snapshot = selectedSabotage?.snapshot;
    const nativeNow = sabotage.nativeTime(now);
    const closed = snapshot ? closedSabotageRooms(snapshot, nativeNow) : [];
    const closedDoors = DOORS.filter((door) => closed.includes(door.room)).map((door) => door.wall);
    const local = players.find((player) => player.agent === identity);
    if (!local) return;
    if (local.dead && !lastDead) playSound("kill");
    lastDead = local.dead;
    if (vent && (local.dead || verifiedRole !== 1)) changeVent(undefined, false);
    const lightsOut = !!snapshot?.lights;
    const commsOut = !!snapshot?.comms;
    const crisis = snapshot?.crisis ?? null;
    const vision = sabotageVision((verifiedRole === 1 ? state.settings.impostor_vision : state.settings.crew_vision) ?? 0,
      verifiedRole, local.dead, lightsOut);
    const previousAirlock = airlock;
    airlock = local.dead || vent ? { phase: "idle" } : airlockStep(airlock, self.x, self.y, wallTime);
    if (previousAirlock.phase === "idle" && airlock.phase === "cycling") playSound("doors");
    const airlockDoors = airlockWalls(airlock, wallTime);
    const walls = closed.length || airlockDoors.length ? [...wallsWith(closed), ...airlockDoors] : WALLS;
    const dx = Number(keys.has("d") || keys.has("arrowright")) - Number(keys.has("a") || keys.has("arrowleft"));
    const dy = Number(keys.has("s") || keys.has("arrowdown")) - Number(keys.has("w") || keys.has("arrowup"));
    const direction = Math.hypot(dx, dy);
    if (direction && !vent && !station.open && !tasks.active && !sabotage.active) {
      const distance = WALK_SPEED * state.settings.player_speed / 100 * elapsed / (1000 / 60);
      const steps = Math.ceil(distance / WALK_SPEED);
      for (let i = 0; i < steps; i++) {
        const step = distance / (steps * direction);
        self = moveWithin(self.x, self.y, dx * step, dy * step, local.dead, walls);
      }
    }
    const inReach = (point: Point) => !vent && mapInteractionReach(self, point, vision, walls);
    const atVitals = inReach(VITALS);
    const atSecurity = inReach(SECURITY_CONSOLE);
    vitals.disabled = !atVitals || tasks.active || sabotage.active;
    cameras.disabled = !atSecurity || tasks.active || sabotage.active;
    if (station.open && (vitalsList.hidden ? !atSecurity : !atVitals)) station.close();
    nearVent = !vent && !station.open && !tasks.active && !sabotage.active ? usableVent(self, verifiedRole, local.dead, vision, walls) : undefined;
    ventButton.hidden = verifiedRole !== 1 || local.dead;
    ventButton.disabled = !vent && !nearVent;
    const ventLabel = vent ? "Leave maintenance (F)" : "Enter maintenance (F)";
    if (ventButton.textContent !== ventLabel) ventButton.textContent = ventLabel;
    if (renderedVent !== vent) {
      renderedVent = vent;
      const here = vent;
      ventLinks.replaceChildren(...(here ? here.links.map((id) => {
        const button = document.createElement("button");
        const destination = linkedVent(here, id)!;
        button.type = "button";
        button.dataset.vent = String(id);
        button.textContent = destination.room;
        return button;
      }) : []));
    }
    const fixing = sabotage.tick(self, walls, local.dead, !!direction || station.open || tasks.active || sabotage.active, now, vision, !!vent);
    tasks.tick(self, walls, now, vision, !!vent || station.open);
    atEmergency = !local.dead && inReach(EMERGENCY);
    emergency.disabled = !atEmergency || meetingPending || tasks.active || state.emergencies_left < 1 || Boolean(crisis || snapshot?.expired_crisis) ||
      state.emergency_ready_at == null || wallTime < state.emergency_ready_at;
    reportTarget = local.dead ? null : bodies.find(inReach)?.death ?? null;
    report.hidden = !reportTarget;
    report.disabled = !reportTarget || meetingPending || tasks.active || !!snapshot?.expired_crisis;
    movement?.tick(now, self, peers, !!vent);
    const canKill = verifiedRole === 1 && !local.dead && !!sendKill;
    const radius = canKill ? killRadius(state.settings.kill_distance) : 0;
    const wait = state.kill_ready_at == null ? Infinity :
      state.kill_ready_at - (snapshot ? sabotage.nativeTime(now) : wallTime);
    if (pendingKill && players.some((p) => p.seat === pendingKill?.seat && p.dead)) {
      pendingKill = null;
      killStatus.textContent = "Kill confirmed.";
    } else if (pendingKill && now - pendingKill.sentAt >= 3000) {
      pendingKill = null;
      killStatus.textContent = "Still waiting for confirmation. You can retry.";
    }
    let closest = radius;
    killTarget = null;
    const dots: CanvasView["dots"] = [];
    const participants: MapParticipant[] = [];
    const cameraDots = [];
    for (const player of players) {
      const isMe = player.agent === identity;
      const remote = isMe ? undefined : movement?.position(player.agent, now);
      const p = isMe ? self : player.dead && remote?.inVent ? undefined : remote;
      const participant = { agent: player.agent, dead: player.dead, position: p ? { x: p.x, y: p.y } : null,
        inVent: isMe ? !!vent : !!(p && remote?.inVent) };
      participants.push(participant);
      if (p && !participant.dead && !participant.inVent) cameraDots.push({ x: p.x, y: p.y, color: colorHex(player.color) });
      if (!p || (!isMe && !mapPlayerVisible({ ...self, dead: local.dead }, participant, vision, walls))) continue;
      if (canKill && !vent && !isMe && !player.dead && player.seat !== null) {
        const distance = dist(self.x, self.y, p.x, p.y);
        if (distance < closest && lineOfSight(self.x, self.y, p.x, p.y, walls)) {
          closest = distance;
          killTarget = { victim_seat: player.seat, x: Math.round(p.x), y: Math.round(p.y), name: player.name };
        }
      }
      dots.push({
        ...p, keyB64: player.agent, name: player.name, color: colorHex(player.color),
        dead: player.dead, isMe, hidden: isMe && !!vent, isImpostorView: canKill && isMe && !vent,
      });
    }
    kill.hidden = !canKill;
    kill.disabled = !canKill || !killTarget || wait > 0 || !!pendingKill || meetingPending ||
      tasks.active || sabotage.active || !!snapshot?.expired_crisis;
    const killLabel = wait > 0 && Number.isFinite(wait) ? `Kill in ${Math.ceil(wait / 1000)}s` :
      killTarget ? `Kill ${killTarget.name} (Q)` : "Kill (Q)";
    if (kill.textContent !== killLabel) kill.textContent = killLabel;
    if (station.open && !cameraCanvas.hidden && cameraContext) drawCameras(cameraContext, cameraDots, walls);
    if (station.open && !vitalsList.hidden) {
      const lines = players.map((player, index) => {
        const condition = player.dead ? "Deceased" : participants[index].position ? "Alive" : "Disconnected";
        return player.name + " · " + condition + (player.role === 0 ? " · Verified crew" : player.role === 1 ? " · Verified impostor" : "");
      });
      const nextLabel = JSON.stringify(lines);
      if (nextLabel !== vitalsLabel) {
        vitalsLabel = nextLabel;
        vitalsList.replaceChildren(...lines.map((text) => {
          const item = document.createElement("li");
          item.textContent = text;
          return item;
        }));
      }
    }
    draw(ctx, {
      dots, walls, airlockDoors, closedDoors,
      bodies, atEmergency, lightsOut, atLights: fixing.atLights, atComms: fixing.atComms, commsOut,
      atVitals, atSecurity, crisis, killRadius: radius, nearVent: nearVent?.id ?? null,
      myTasks: commsOut ? [] : assigned, myDone: tasks.done,
      taskHold: fixing.progress === null ? null : { ...self, progress: fixing.progress },
      tasksDoneTotal: state.tasks_done, taskTarget: state.task_target,
      vision, minimapTasks: commsOut ? [] : state.tasks.map((task) => task.id),
    });
    const transportStatus = movement?.connected ? "Movement connected" : "Movement reconnecting · you can still explore";
    if (status.textContent !== transportStatus) status.textContent = transportStatus;
    const room = roomAt(self.x, self.y)?.name ?? "Corridor";
    if (location.textContent !== room) location.textContent = room;
    if (view) {
      const previousWalls = view.walls;
      const geometryChanged = lightsOut !== view.lightsOut || walls.length !== previousWalls.length ||
        walls.some((wall, i) => wall !== previousWalls[i]);
      view = { ...view, players: participants, walls, closedDoors: [...closedDoors, ...airlockDoors],
        lockdown: snapshot ? { sampledAt: Number(snapshot.sampled_at_ms), nativeNow, doors: snapshot.doors } : null,
        lightsOut, visionRadius: vision, occluded: (from, to) => !lineOfSight(from.x, from.y, to.x, to.y, walls) };
      if (geometryChanged || now - lastViewSample >= 100) {
        lastViewSample = now;
        onViewChange?.(view);
      }
    }
    const rows = dots.map(({ keyB64, name, color, isMe }) => ({ keyB64, name, color, isMe }));
    const label = JSON.stringify(rows);
    if (label !== rosterLabel) {
      rosterLabel = label;
      roster.replaceChildren(...rows.map((row) => {
        const item = document.createElement("li");
        item.style.setProperty("--player-color", row.color);
        item.textContent = row.name + (row.isMe ? " (you)" : "");
        return item;
      }));
    }
  }

  return {
    snapshot: () => view,
    update({ authenticated, paused, state: latest, dna, lobby, roleCommit, sabotage: latestSabotage, identity: agent, sign, hash, role, submit, submitScan, callMeeting, requestKill, toBytes }: MapUpdate) {
      const binding = latestSabotage?.snapshot.lobby === lobby ? latestSabotage : undefined;
      const commit = roleCommit ?? binding?.snapshot.role_commit ?? null;
      const usable = !paused && authenticated && dna && agent && latest && lobby &&
        latest.phase === "playing" && Number.isInteger(latest.my_seat);
      const nextScope = usable ? JSON.stringify([dna, lobby, agent, latest.my_seat]) : null;
      if (!authenticated || !latest || !agent || !lobby) {
        const hadView = view !== null;
        view = null;
        if (hadView) onViewChange?.(null);
      } else if (!usable || scope !== nextScope || view?.phase !== latest.phase || view.roleCommit !== commit ||
          view.players.some(player => player.dead !== latest.players.find(row => hash(row.key) === player.agent)?.dead)) {
        view = { lobby, roleCommit: commit, phase: latest.phase, identity: agent, walls: WALLS, closedDoors: [], lockdown: null,
          lightsOut: false, visionRadius: null, players: latest.players.map(player => ({ agent: hash(player.key),
            dead: player.dead, position: null, inVent: false })), occluded: (from, to) => !lineOfSight(from.x, from.y, to.x, to.y) };
        lastViewSample = -Infinity;
        onViewChange?.(usable ? null : view);
      }
      if (!usable || !latest || !agent || !dna || !lobby) {
        if (vent) changeVent(undefined, false);
        nearVent = undefined;
        ventButton.disabled = true;
        if (!authenticated || !latest || latest.phase === "ended" || latest.phase === "lobby") scope = null;
        panel.hidden = true;
        if (station.open) station.close();
        keys.clear();
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        movement?.stop();
        tasks.update(null);
        sabotage.update(null, false, null);
        selectedSabotage = null;
        state = null;
        contactMeeting = undefined;
        sendKill = undefined;
        killTarget = null;
        pendingKill = null;
        return;
      }
      if (!nextScope) return;
      if (scope !== nextScope) {
        movement?.stop();
        if (vent) changeVent(undefined, false);
        nearVent = undefined;
        ventButton.disabled = true;
        keys.clear();
        if (station.open) station.close();
        lastDead = false;
        scope = nextScope;
        pendingKill = null;
        meetingPending = false;
        killStatus.textContent = "";
        meetingStatus.textContent = "";
        self = spawnFor(latest.my_seat);
        airlock = { phase: "idle" };
        movement = sign ? new BrowserMovement(dna, lobby, agent, sign) : null;
      }
      identity = agent;
      state = latest;
      verifiedRole = role;
      selectedSabotage = binding ?? null;
      sabotage.update(selectedSabotage, true, role);
      contactMeeting = callMeeting;
      sendKill = requestKill;
      players = latest.players.filter((player) => Number.isInteger(player.seat)).map((player) => ({
        name: player.name, seat: player.seat, dead: player.dead, color: player.color, role: player.role, agent: hash(player.key),
      }));
      peers.clear();
      for (const player of players) if (player.agent !== identity) peers.add(player.agent);
      bodies = (latest.bodies ?? []).flatMap((body) => {
        if (!body.at || !body.death) return [];
        const player = players.find((row) => row.agent === hash(body.key));
        return player ? [{ ...body.at, death: toBytes(body.death), name: player.name, color: colorHex(player.color) }] : [];
      });
      const objectives = browserAssignments(latest.tasks, latest.task_target, latest.player_count - latest.impostor_count);
      assigned = role != null ? objectives.map((task) => task.id) : [];
      tasks.update({
        scope: nextScope, role, assigned: objectives, done: latest.my_tasks_done, submit, submitScan,
        disrupted: !!selectedSabotage?.snapshot.comms,
      });
      panel.hidden = false;
      if (!frame) {
        previous = performance.now();
        frame = requestAnimationFrame(tick);
      }
    },
  };
}
