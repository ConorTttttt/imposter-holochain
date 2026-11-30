import { Sounds, type Sfx } from "../game/sound.js";
import {
  COMMS_PANEL, CRISES, LIGHTS_PANEL, ROOMS, roomAt, TASK_HOLD_MS, TUNING,
  type CrisisKind, type Wall,
} from "../game/world.js";
import { mapInteractionReach } from "./map-view.js";
import type { Point } from "./movement-wire.js";

export type SabotageAction =
  | { kind: "lights" | "comms" }
  | { kind: "doors"; room: number }
  | { kind: "crisis"; crisis: CrisisKind };

export type SabotageSnapshot<Action = string> = {
  lobby: Action;
  role_commit: Action;
  sampled_at_ms: number;
  lights: Action | null;
  lights_ready_at_ms: number;
  comms: Action | null;
  comms_ready_at_ms: number;
  doors: { room: number; until_ms: number }[];
  doors_ready_at_ms: number;
  crisis: { start: Action; kind: CrisisKind; ends_at_ms: number; panels: boolean[] } | null;
  crisis_ready_at_ms: number;
  expired_crisis: { start: Action; kind: CrisisKind } | null;
};

export type SabotageRepair = { start: string; panel: number };
export type SabotageBinding = {
  snapshot: SabotageSnapshot;
  start?: (action: SabotageAction) => Promise<void>;
  repair?: (action: SabotageRepair) => Promise<void>;
};

export function sabotageVision(vision: number, role: 0 | 1 | null, dead: boolean, lightsOut: boolean) {
  if (dead) return null;
  if (!lightsOut) return vision || null;
  return Math.min(vision || Infinity, role === 1 ? TUNING.lightsOutImpostorVision : TUNING.lightsOutCrewVision);
}

export function closedSabotageRooms(snapshot: SabotageSnapshot, now: number) {
  return snapshot.doors.filter((door) => door.until_ms > now).map((door) => door.room);
}

export function nativeSampleTime(sampledAt: number | bigint, receivedAt: number, now: number) {
  return Number(sampledAt) + Math.max(0, now - receivedAt);
}

export function nearbySabotageRepair(snapshot: SabotageSnapshot, self: Point, walls: Wall[], now: number, vision: number | null = null) {
  const candidates = [];
  if (snapshot.crisis && snapshot.crisis.ends_at_ms > now) {
    const { start, kind, panels } = snapshot.crisis;
    const reactor = kind === "reactor";
    for (const [panel, point] of CRISES[kind].panels.entries()) {
      if (reactor || !panels[panel]) candidates.push({ start, panel, point, reactor, label: CRISES[kind].label });
    }
  }
  if (snapshot.lights) candidates.push({ start: snapshot.lights, panel: 0, point: LIGHTS_PANEL, reactor: false, label: "Electrical Systems" });
  if (snapshot.comms) candidates.push({ start: snapshot.comms, panel: 0, point: COMMS_PANEL, reactor: false, label: "Communications Array" });
  return candidates.find(({ point }) => mapInteractionReach(self, point, vision, walls));
}

type Choice = { label: string; action: SabotageAction };
const choices: Choice[] = [
  { label: "Cut lights", action: { kind: "lights" } },
  { label: "Disrupt communications", action: { kind: "comms" } },
  ...(Object.entries(CRISES) as [CrisisKind, (typeof CRISES)[CrisisKind]][]).map(([crisis, { label }]): Choice =>
    ({ label, action: { kind: "crisis", crisis } })),
];

export function sabotageAvailability(snapshot: SabotageSnapshot, action: SabotageAction, now: number) {
  if (snapshot.expired_crisis) return "Round result pending";
  let readyAt = 0;
  switch (action.kind) {
    case "lights":
      if (snapshot.lights) return "Lights out";
      readyAt = snapshot.lights_ready_at_ms;
      break;
    case "comms":
      if (snapshot.comms) return "Communications down";
      readyAt = snapshot.comms_ready_at_ms;
      break;
    case "doors":
      readyAt = snapshot.doors_ready_at_ms;
      break;
    case "crisis":
      if (snapshot.crisis) return "Crisis active";
      readyAt = snapshot.crisis_ready_at_ms;
      break;
  }
  return readyAt > now ? `${Math.ceil((readyAt - now) / 1000)}s` : "";
}

type Nearby = ReturnType<typeof nearbySabotageRepair>;

export function mountBrowserSabotage(panel: HTMLElement, canvas: HTMLCanvasElement) {
  const trigger = panel.querySelector<HTMLButtonElement>("#open-sabotage")!;
  const menu = panel.querySelector<HTMLDialogElement>("#sabotage-menu")!;
  const actions = menu.querySelector<HTMLElement>(".actions")!;
  const rooms = menu.querySelector<HTMLSelectElement>("select")!;
  const warning = panel.querySelector<HTMLElement>("#sabotage-warning")!;
  const repair = panel.querySelector<HTMLButtonElement>("#use-repair")!;
  const progress = panel.querySelector<HTMLProgressElement>("#repair-progress")!;
  const status = panel.querySelector<HTMLElement>("#sabotage-status")!;
  const timer = panel.querySelector<HTMLElement>("#crisis-timer")!;
  let binding: SabotageBinding | null = null;
  let scope = "";
  let received = 0;
  let playing = false;
  let role: 0 | 1 | null = null;
  let near: Nearby;
  let holding = false;
  let hold: { start: string; panel: number; began: number; sent: number } | null = null;
  let pending: Promise<void> | null = null;
  let sounds: Sounds | null = null;

  ROOMS.forEach((room, i) => {
    if (room.doors.length) rooms.add(new Option(room.name, String(i)));
  });
  const controls = [...choices, { label: "Lock room", action: { kind: "doors", room: 0 } } as Choice]
    .map(({ label, action }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => {
        if (button.disabled || !binding?.start) return;
        const selected = action.kind === "doors" ? { ...action, room: Number(rooms.value) } : action;
        const start = binding.start;
        menu.close();
        run(() => start(selected));
      });
      actions.append(button);
      return { button, label, action };
    });

  function setText(element: HTMLElement, value: string) {
    if (element.textContent !== value) element.textContent = value;
  }

  function release() {
    holding = false;
    hold = null;
  }

  function play(sound: Sfx) {
    sounds?.play(sound);
  }

  function enableSound() {
    if (!sounds && typeof AudioContext === "function") sounds = new Sounds();
  }

  function run(operation: () => Promise<void>) {
    const startedScope = scope;
    setText(status, "");
    const result = Promise.resolve().then(operation);
    pending = result;
    void result.catch(() => {
      if (scope === startedScope && pending === result) setText(status, "Action unavailable. Check the round and try again.");
    }).finally(() => {
      if (pending === result) pending = null;
    });
  }

  function keyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (key === "e" && !event.repeat && !repair.hidden && !repair.disabled) {
      event.preventDefault();
      holding = true;
    }
    if (key === "s" && event.shiftKey && !event.repeat && !trigger.hidden && !trigger.disabled) {
      event.preventDefault();
      trigger.click();
    }
  }

  canvas.addEventListener("keydown", keyDown);
  panel.addEventListener("pointerdown", enableSound, { once: true });
  panel.addEventListener("keydown", enableSound, { once: true });
  canvas.addEventListener("blur", release);
  window.addEventListener("blur", release);
  window.addEventListener("pagehide", release);
  window.addEventListener("keyup", (event) => {
    if (event.key.toLowerCase() === "e" || event.target === repair && [" ", "Enter"].includes(event.key)) release();
  });
  repair.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || repair.disabled) return;
    event.preventDefault();
    holding = true;
    repair.setPointerCapture(event.pointerId);
  });
  repair.addEventListener("lostpointercapture", release);
  repair.addEventListener("blur", release);
  repair.addEventListener("keydown", (event) => {
    if (!event.repeat && [" ", "Enter"].includes(event.key) && !repair.disabled) {
      event.preventDefault();
      holding = true;
    }
  });
  trigger.addEventListener("click", () => {
    if (!trigger.disabled && !menu.open) menu.showModal();
  });
  menu.addEventListener("close", () => {
    if (playing) canvas.focus({ preventScroll: true });
  });

  return {
    get active() { return menu.open; },
    get canRepair() { return !repair.hidden && !repair.disabled; },
    update(next: SabotageBinding | null, active: boolean, verifiedRole: 0 | 1 | null) {
      const nextScope = next ? JSON.stringify([next.snapshot.lobby, next.snapshot.role_commit]) : "";
      const previous = binding?.snapshot;
      playing = active;
      role = verifiedRole;
      if (scope !== nextScope || !active) {
        release();
        near = undefined;
        pending = null;
        setText(status, "");
        if (menu.open) menu.close();
      }
      if (active && next && previous && scope === nextScope) {
        if (next.snapshot.crisis && next.snapshot.crisis.start !== previous.crisis?.start) play("alarm");
        if (next.snapshot.lights && next.snapshot.lights !== previous.lights) play("lights");
        if (next.snapshot.comms && next.snapshot.comms !== previous.comms) play("comms");
        if (next.snapshot.doors.some(door => !previous.doors.some(old => old.room === door.room && old.until_ms === door.until_ms))) play("doors");
        if (previous.crisis && !next.snapshot.crisis && !next.snapshot.expired_crisis ||
            previous.lights && !next.snapshot.lights || previous.comms && !next.snapshot.comms) play("task");
      }
      if (scope !== nextScope || previous?.sampled_at_ms !== next?.snapshot.sampled_at_ms) received = performance.now();
      scope = nextScope;
      binding = next;
    },
    tick(self: Point, walls: Wall[], dead: boolean, blocked: boolean, now: number, vision: number | null, inVent: boolean) {
      const snapshot = binding?.snapshot;
      const nativeNow = snapshot ? nativeSampleTime(snapshot.sampled_at_ms, received, now) : 0;
      const crisis = snapshot?.crisis;
      const expired = snapshot?.expired_crisis || crisis && nativeNow >= crisis.ends_at_ms;
      trigger.hidden = !snapshot || role !== 1 || !binding?.start;
      trigger.disabled = !playing || blocked || !!pending || !!expired;
      for (const { button, label, action } of controls) {
        const unavailable = snapshot ? sabotageAvailability(snapshot, action, nativeNow) : "Unavailable";
        button.disabled = !playing || role !== 1 || !binding?.start || !!unavailable || !!pending || !!expired;
        setText(button, unavailable ? `${label} · ${unavailable}` : label);
      }
      const alerts = [];
      if (snapshot?.lights) alerts.push("Lights out. Repair at Electrical Systems.");
      if (snapshot?.comms) alerts.push("Communications down. Repair at Communications Array.");
      setText(warning, alerts.join(" "));
      setText(timer, expired ? "Crisis time expired. Awaiting the round result." : crisis ?
        `${CRISES[crisis.kind].label} · ${Math.ceil((crisis.ends_at_ms - nativeNow) / 1000)}s · ` +
        CRISES[crisis.kind].panels.map((point, i) => `${roomAt(point.x, point.y)?.name ?? "Console"} ${i + 1} ${crisis.panels[i] ? (crisis.kind === "reactor" ? "held" : "fixed") : "open"}`).join(" · ") : "");
      near = playing && snapshot && !dead && !inVent && !expired ? nearbySabotageRepair(snapshot, self, walls, nativeNow, vision) : undefined;
      repair.hidden = !near || !binding?.repair;
      repair.disabled = repair.hidden || blocked;
      setText(repair, near ? `Hold to repair ${near.label} (E)` : "Hold to repair (E)");
      if (!holding || !near || repair.disabled) hold = null;
      else if (hold?.start !== near.start || hold?.panel !== near.panel) {
        hold = { start: near.start, panel: near.panel, began: now, sent: -Infinity };
      }
      let amount: number | null = null;
      if (hold && near && binding?.repair) {
        amount = near.reactor ? 0.5 + 0.5 * Math.sin(now / 150) : Math.min(1, (now - hold.began) / TASK_HOLD_MS);
        if (!pending && (near.reactor ? now - hold.sent >= TUNING.reactorConfirmEveryMs : amount === 1)) {
          const submit = binding.repair;
          const input = { start: hold.start, panel: hold.panel };
          hold.sent = now;
          if (!near.reactor) release();
          run(() => submit(input));
        }
      }
      progress.hidden = amount === null;
      if (amount !== null) progress.value = amount;
      return { atLights: near?.start === snapshot?.lights && !!near, atComms: near?.start === snapshot?.comms && !!near, progress: amount };
    },
    nativeTime(now: number) {
      return binding ? nativeSampleTime(binding.snapshot.sampled_at_ms, received, now) : Date.now();
    },
  };
}
