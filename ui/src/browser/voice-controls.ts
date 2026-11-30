import type { SignMovement } from "./movement.js";
import { BrowserVoice } from "./voice.js";
import type { BrowserMapView } from "./map-view.js";
import { voiceLevels, type VoicePlayer } from "./voice-policy.js";

type VoiceUpdate = {
  dna: string;
  lobby: string;
  identity: string;
  roleCommit: string | null;
  phase: "lobby" | "playing" | "meeting" | "ended";
  sign: SignMovement;
  crewVision: number;
  impostorVision: number;
  players: VoicePlayer[];
};

export function mountBrowserVoice() {
  const panel = document.querySelector<HTMLElement>("#browser-voice")!;
  const enable = panel.querySelector<HTMLButtonElement>("#voice-enable")!;
  const mic = panel.querySelector<HTMLButtonElement>("#voice-microphone")!;
  const mute = panel.querySelector<HTMLButtonElement>("#voice-mute")!;
  const deafen = panel.querySelector<HTMLButtonElement>("#voice-deafen")!;
  const resume = panel.querySelector<HTMLButtonElement>("#voice-resume")!;
  const ptt = panel.querySelector<HTMLInputElement>("#voice-ptt")!;
  const hold = panel.querySelector<HTMLButtonElement>("#voice-hold")!;
  const volume = panel.querySelector<HTMLInputElement>("#voice-volume")!;
  const device = panel.querySelector<HTMLSelectElement>("#voice-device")!;
  const audioSettings = panel.querySelector<HTMLElement>("#voice-settings")!;
  const status = panel.querySelector<HTMLElement>("#voice-status")!;
  const talking = panel.querySelector<HTMLElement>("#voice-talking")!;
  let voice: BrowserVoice | null = null;
  let selected: VoiceUpdate | null = null;
  let map: BrowserMapView | null = null;
  let sampledAt = 0;
  let timer: number | undefined;
  let muted = false;
  let deafened = false;
  let keyHeld = false;
  let pointerHeld = false;

  function setText(element: HTMLElement, text: string) {
    if (element.textContent !== text) element.textContent = text;
  }

  function applyControls() {
    voice?.controls(muted || ptt.checked && !keyHeld && !pointerHeld, deafened, Number(volume.value));
    render();
  }

  function applyPolicy() {
    if (!selected || !voice) return;
    const self = selected.players.find(player => player.agent === selected?.identity);
    if (self) voice.policy(voiceLevels(selected.phase, self, selected.players,
      selected.crewVision, selected.impostorVision, map));
  }

  function render() {
    audioSettings.hidden = !voice;
    setText(enable, voice ? "Disable voice" : "Enable voice");
    setText(mic, voice?.micOn ? "Release microphone" : "Start microphone");
    mic.disabled = Boolean(voice?.micPending);
    setText(mute, muted ? "Unmute" : "Mute");
    setText(deafen, deafened ? "Undeafen" : "Deafen");
    mute.setAttribute("aria-pressed", String(muted));
    deafen.setAttribute("aria-pressed", String(deafened));
    resume.hidden = !voice?.playbackBlocked;
    hold.disabled = !ptt.checked || !voice?.micOn || muted || deafened;
    status.dataset.connection = !voice ? "off" : voice.connected ? "connected" : "reconnecting";
    setText(status, !voice ? "Voice off." : voice.microphoneError || (voice.micPending ? "Waiting for microphone permission…" :
      voice.connected ? "Voice connected." : "Voice reconnecting…"));
    const speakers = new Set(voice?.talking());
    setText(talking, selected?.players.filter(player => speakers.has(player.agent)).map(player => player.name).join(", ") ?? "");
  }

  function stop() {
    window.clearInterval(timer);
    timer = undefined;
    voice?.stop();
    voice = null;
    keyHeld = pointerHeld = false;
    muted = deafened = false;
    device.replaceChildren(new Option("Default microphone", ""));
    render();
  }

  async function listDevices(current: BrowserVoice) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (voice !== current) return;
      const value = device.value;
      const inputs = devices.filter(input => input.kind === "audioinput" && input.deviceId && input.deviceId !== "default");
      device.replaceChildren(new Option("Default microphone", ""), ...inputs.map((input, index) =>
        new Option(input.label || "Microphone " + (index + 1), input.deviceId)));
      if (inputs.some(input => input.deviceId === value)) device.value = value;
    } catch {
      // The default input remains available when enumeration is restricted.
    }
  }

  enable.addEventListener("click", () => {
    if (voice) return stop();
    if (!selected) return;
    const { dna, lobby, identity, sign } = selected;
    voice = new BrowserVoice(dna, lobby, identity, sign);
    void voice.resumeAudio();
    void listDevices(voice);
    applyPolicy();
    applyControls();
    voice.tick(performance.now());
    timer = window.setInterval(() => {
      const now = performance.now();
      if (map && now - sampledAt > 1000) {
        map = null;
        applyPolicy();
      }
      voice?.tick(now);
      render();
    }, 200);
  });
  mic.addEventListener("click", () => {
    if (!voice) return;
    if (voice.micOn) voice.stopMic();
    else {
      const current = voice;
      void current.resumeAudio();
      void current.startMic(device.value).then(() => listDevices(current)).finally(render);
    }
    render();
  });
  device.addEventListener("change", () => {
    if (voice?.micOn) void voice.startMic(device.value).finally(render);
  });
  mute.addEventListener("click", () => { muted = !muted; applyControls(); });
  deafen.addEventListener("click", () => { deafened = !deafened; applyControls(); });
  resume.addEventListener("click", () => { void voice?.resumeAudio().then(render); });
  ptt.addEventListener("change", () => { keyHeld = pointerHeld = false; applyControls(); });
  volume.addEventListener("input", applyControls);
  hold.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    hold.setPointerCapture(event.pointerId);
    pointerHeld = true;
    applyControls();
  });
  hold.addEventListener("lostpointercapture", () => { pointerHeld = false; applyControls(); });
  window.addEventListener("keydown", event => {
    if (!voice?.micOn || !ptt.checked || event.key.toLowerCase() !== "v" || event.repeat ||
        event.altKey || event.ctrlKey || event.metaKey ||
        (event.target instanceof HTMLElement && event.target.closest("input, select, textarea, [contenteditable]"))) return;
    event.preventDefault();
    keyHeld = true;
    applyControls();
  });
  window.addEventListener("keyup", event => {
    if (keyHeld && event.key.toLowerCase() === "v") { keyHeld = false; applyControls(); }
  });
  function release() {
    keyHeld = pointerHeld = false;
    applyControls();
  }
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(); });
  window.addEventListener("pagehide", stop);

  return {
    update(next: VoiceUpdate | null) {
      const identity = next?.identity;
      if (!next?.players.some(player => player.agent === identity)) next = null;
      if (next?.lobby !== selected?.lobby || next?.identity !== selected?.identity || next?.dna !== selected?.dna) {
        map = null;
        stop();
      }
      if (selected?.phase !== next?.phase || selected?.roleCommit !== next?.roleCommit) map = null;
      selected = next;
      panel.hidden = !next;
      applyPolicy();
    },
    map(sample: BrowserMapView | null) {
      if (!sample) {
        map = null;
        applyPolicy();
        return;
      }
      if (!selected || sample.lobby !== selected.lobby || sample.identity !== selected.identity ||
          sample.phase !== selected.phase || !sample.roleCommit || sample.roleCommit !== selected.roleCommit) return;
      map = sample;
      sampledAt = performance.now();
      applyPolicy();
    },
    diagnostics: () => voice?.diagnostics() ?? null,
  };
}
