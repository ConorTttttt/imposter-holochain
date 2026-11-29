import { MOVEMENT_PATH, movementChallenge, movementDigest } from "./movement-wire.js";
import type { SignMovement } from "./movement.js";
import { isVoicePeer, isVoiceSignal, VOICE_FRAME_LIMIT, VOICE_PROTOCOL,
  type RoutedVoiceSignal, type VoicePayload, type VoicePeer, type VoiceSignal } from "./voice-wire.js";

type Peer = {
  remote: VoicePeer;
  attempt: string;
  pc: RTCPeerConnection;
  disconnectedAt: number;
  connectedInMs: number | null;
  sender?: RTCRtpSender;
  track: MediaStreamTrack | null;
  sentDescription: boolean;
  localIce: RTCIceCandidate[];
  remoteIce: RTCIceCandidateInit[];
  incoming: Promise<void>;
  gain: GainNode;
  analyser: AnalyserNode;
  target: number;
  source?: MediaStreamAudioSourceNode;
  sink?: HTMLAudioElement;
};

export class BrowserVoice {
  private socket: WebSocket | null = null;
  private retryAt = 0;
  private openedAt = 0;
  private expiresAt = Infinity;
  private self: VoicePeer | null = null;
  private rtc: RTCConfiguration = {};
  private readonly peers = new Map<string, Peer>();
  private readonly roster = new Map<string, VoicePeer>();
  private readonly context = new AudioContext();
  private readonly output = this.context.createGain();
  private readonly samples = new Float32Array(512);
  private track: MediaStreamTrack | null = null;
  private captureGeneration = 0;
  private capturing = false;
  private stopped = false;
  private levels = new Map<string, { receive: number; send: boolean }>();
  private muted = false;
  private deafened = false;
  private volume = 1;
  playbackBlocked = false;
  microphoneError = "";
  negotiationErrors = 0;

  constructor(
    private readonly dna: string,
    private readonly lobby: string,
    private readonly agent: string,
    private readonly sign: SignMovement,
  ) {
    this.output.connect(this.context.destination);
  }

  get connected() { return this.self !== null; }
  get micOn() { return Boolean(this.track); }
  get micPending() { return this.capturing; }

  async resumeAudio() {
    // A browser can leave resume pending until a later trusted gesture.
    this.playbackBlocked = this.context.state !== "running";
    try {
      await this.context.resume();
      await Promise.all([...this.peers.values()].map(peer => peer.sink?.play()));
      this.playbackBlocked = this.context.state !== "running";
    } catch {
      this.playbackBlocked = true;
    }
  }

  async startMic(device?: string) {
    if (this.stopped || this.capturing) return;
    this.stopMic();
    const generation = this.captureGeneration;
    this.capturing = true;
    this.microphoneError = "";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true,
          ...(device ? { deviceId: { exact: device } } : {}) },
      });
      const [track, ...unused] = stream.getAudioTracks();
      unused.forEach(extra => extra.stop());
      if (generation !== this.captureGeneration) return track?.stop();
      if (!track) throw Error("No audio track");
      this.track = track;
      track.addEventListener("ended", () => {
        if (this.track !== track) return;
        this.stopMic();
        this.microphoneError = "Microphone disconnected.";
      }, { once: true });
      this.applyLevels();
    } catch (error) {
      if (generation === this.captureGeneration) {
        this.microphoneError = error instanceof DOMException && error.name === "NotAllowedError"
          ? "Microphone permission was denied." : "Microphone unavailable. Check the selected input.";
      }
    } finally {
      if (generation === this.captureGeneration) this.capturing = false;
    }
  }

  stopMic() {
    this.captureGeneration++;
    this.capturing = false;
    this.track?.stop();
    this.track = null;
    this.applyLevels();
  }

  controls(muted: boolean, deafened: boolean, volume: number) {
    this.muted = muted;
    this.deafened = deafened;
    this.volume = volume;
    this.output.gain.setTargetAtTime(deafened ? 0 : volume, this.context.currentTime, 0.025);
    this.applyLevels();
  }

  policy(levels: Map<string, { receive: number; send: boolean }>) {
    this.levels = levels;
    for (const agent of this.peers.keys()) if (!levels.has(agent)) this.closePeer(agent);
    this.applyLevels();
  }

  private applyLevels() {
    if (this.track) this.track.enabled = !this.muted && !this.deafened;
    for (const [agent, peer] of this.peers) {
      const level = this.levels.get(agent);
      const gain = level?.receive ?? 0;
      if (Math.abs(peer.target - gain) >= 0.005 || gain === 0 && peer.target !== 0) {
        peer.target = gain;
        peer.gain.gain.setTargetAtTime(gain, this.context.currentTime, 0.08);
      }
      const track = level?.send && !this.muted && !this.deafened ? this.track : null;
      if (peer.sender && track !== peer.track) {
        peer.track = track;
        void peer.sender.replaceTrack(track).catch(() => {
          if (this.peers.get(agent) === peer) this.failed(peer);
        });
      }
    }
  }

  tick(now: number) {
    if (this.stopped) return;
    if (this.socket && (!this.connected && now - this.openedAt > 8000 ||
        Date.now() > this.expiresAt - 600_000)) this.disconnect();
    if (!this.socket && now >= this.retryAt) {
      const url = new URL(MOVEMENT_PATH, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(url, VOICE_PROTOCOL);
      this.socket = socket;
      this.openedAt = now;
      socket.onmessage = event => {
        if (this.socket === socket) void this.receive(socket, event.data);
      };
      socket.onclose = event => {
        if (this.socket !== socket) return;
        if (event.code === 1008) this.stopMic();
        this.disconnect();
      };
    }
    for (const remote of this.roster.values()) {
      if (remote.agent <= this.agent || !this.levels.has(remote.agent)) continue;
      const peer = this.peers.get(remote.agent);
      if (peer?.pc.connectionState === "connected" || peer && now - peer.disconnectedAt < 8000) continue;
      if (peer?.pc.signalingState === "stable" && peer.pc.remoteDescription && peer.pc.connectionState !== "closed")
        this.offer(peer, true);
      else {
        this.closePeer(remote.agent);
        this.offer(this.openPeer(remote, crypto.randomUUID().replaceAll("-", "")));
      }
    }
  }

  private async receive(socket: WebSocket, raw: unknown) {
    if (typeof raw !== "string" || raw.length > VOICE_FRAME_LIMIT) return;
    try {
      const packet = JSON.parse(raw);
      if (typeof packet?.nonce === "string" && /^[a-f0-9]{64}$/.test(packet.nonce) && !this.self) {
        const digest = await movementDigest(movementChallenge(location.origin, this.dna, this.lobby, this.agent, packet.nonce));
        const signature = await this.sign(digest);
        if (socket === this.socket && socket.readyState === WebSocket.OPEN && signature.length === 64)
          socket.send(JSON.stringify({ dna: this.dna, lobby: this.lobby, agent: this.agent,
            signature: btoa(String.fromCharCode(...signature)) }));
        return;
      }
      if (packet?.lobby !== this.lobby) return;
      if (packet.ready === true && !this.self && socket.protocol === VOICE_PROTOCOL &&
          isVoicePeer({ agent: this.agent, session: packet.session })) {
        this.self = { agent: this.agent, session: packet.session };
        this.rtc = { iceServers: packet.iceServers, iceTransportPolicy: packet.iceTransportPolicy };
        this.expiresAt = Number.isFinite(packet.expiresAt) ? packet.expiresAt : Infinity;
      } else if (this.self && packet.k === "voice-peers" && Array.isArray(packet.peers) &&
          packet.peers.length <= 12 && packet.peers.every(isVoicePeer)) {
        this.roster.clear();
        for (const remote of packet.peers) if (remote.agent !== this.agent) this.roster.set(remote.agent, remote);
        for (const [agent, peer] of this.peers) {
          if (this.roster.get(agent)?.session !== peer.remote.session) this.closePeer(agent);
        }
      } else if (this.self && packet.to === this.agent && packet.session === this.self.session) {
        const { from, ...signal } = packet;
        if (isVoicePeer(from) && this.roster.get(from.agent)?.session === from.session &&
            this.levels.has(from.agent) && isVoiceSignal(signal)) this.signal({ ...signal, from });
      }
    } catch {
      // Signatures and browser errors are intentionally kept out of diagnostics.
    }
  }

  private send(peer: Peer, payload: VoicePayload) {
    const socket = this.socket;
    if (!this.self || socket?.readyState !== WebSocket.OPEN || this.peers.get(peer.remote.agent) !== peer) return;
    if (socket.bufferedAmount >= 32_768) return this.disconnect();
    const packet: VoiceSignal = { ...payload, k: "voice-signal", lobby: this.lobby,
      to: peer.remote.agent, session: peer.remote.session, attempt: peer.attempt };
    if (isVoiceSignal(packet)) socket.send(JSON.stringify(packet));
  }

  private sendCandidate(peer: Peer, ice: RTCIceCandidate) {
    this.send(peer, { kind: "ice", ice: { candidate: ice.candidate, sdpMid: ice.sdpMid, sdpMLineIndex: ice.sdpMLineIndex } });
  }

  private async describe(peer: Peer, kind: "offer" | "answer", description: RTCSessionDescriptionInit, restart = false) {
    await peer.pc.setLocalDescription(description);
    const sdp = peer.pc.localDescription?.sdp;
    if (!sdp) throw Error("Missing local description");
    this.send(peer, kind === "offer" ? { kind, sdp, restart } : { kind, sdp });
    peer.sentDescription = true;
    for (const candidate of peer.localIce.splice(0)) this.sendCandidate(peer, candidate);
  }

  private offer(peer: Peer, restart = false) {
    peer.disconnectedAt = performance.now();
    if (restart) {
      peer.attempt = crypto.randomUUID().replaceAll("-", "");
      peer.connectedInMs = null;
      peer.sentDescription = false;
      peer.localIce.length = 0;
      peer.remoteIce.length = 0;
    }
    void (async () => {
      if (!peer.sender) {
        peer.sender = peer.pc.addTransceiver("audio", { direction: "sendrecv" }).sender;
        this.applyLevels();
      }
      await this.describe(peer, "offer", await peer.pc.createOffer({ iceRestart: restart }), restart);
    })().catch(() => this.failed(peer));
  }

  private signal(message: RoutedVoiceSignal) {
    const remote = message.from;
    let peer = this.peers.get(remote.agent);
    if (message.kind === "offer") {
      if (remote.agent >= this.agent || peer?.attempt === message.attempt) return;
      // Keep the previous responder until an ICE-restart offer can reuse it.
      if (message.restart && peer?.pc.signalingState === "stable" && peer.pc.remoteDescription) {
        peer.attempt = message.attempt;
        peer.sentDescription = false;
        peer.localIce.length = 0;
        peer.remoteIce.length = 0;
      } else {
        this.closePeer(remote.agent);
        peer = this.openPeer(remote, message.attempt);
      }
    }
    if (!peer || message.attempt !== peer.attempt) return;
    const selected = peer;
    selected.incoming = selected.incoming.then(async () => {
      if (this.peers.get(remote.agent) !== selected || selected.attempt !== message.attempt) return;
      const pc = selected.pc;
      if (message.kind === "ice") {
        const expected = this.agent < remote.agent ? pc.signalingState === "stable" : Boolean(pc.remoteDescription);
        if (expected && pc.remoteDescription) await pc.addIceCandidate(message.ice);
        else if (selected.remoteIce.length < 64) selected.remoteIce.push(message.ice);
        return;
      }
      if (message.kind === "answer" && pc.signalingState !== "have-local-offer") return;
      await pc.setRemoteDescription({ type: message.kind, sdp: message.sdp });
      for (const candidate of selected.remoteIce.splice(0)) await pc.addIceCandidate(candidate);
      if (message.kind === "offer") {
        selected.sender = pc.getTransceivers()[0].sender;
        pc.getTransceivers()[0].direction = "sendrecv";
        this.applyLevels();
        await this.describe(selected, "answer", await pc.createAnswer());
      }
    }).catch(() => this.failed(selected));
  }

  private openPeer(remote: VoicePeer, attempt: string): Peer {
    const pc = new RTCPeerConnection(this.rtc);
    const gain = this.context.createGain();
    gain.gain.value = 0;
    gain.connect(this.output);
    const analyser = this.context.createAnalyser();
    analyser.fftSize = this.samples.length;
    const peer: Peer = { remote, pc, attempt, disconnectedAt: performance.now(), connectedInMs: null,
      track: null, sentDescription: false, localIce: [], remoteIce: [], incoming: Promise.resolve(),
      gain, analyser, target: 0 };
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate) return;
      if (peer.sentDescription) this.sendCandidate(peer, candidate);
      else if (peer.localIce.length < 64) peer.localIce.push(candidate);
    };
    pc.onconnectionstatechange = () => {
      const now = performance.now();
      if (pc.connectionState === "connected") peer.connectedInMs = Math.round(now - peer.disconnectedAt);
      else if (pc.connectionState === "disconnected") peer.disconnectedAt = now;
    };
    pc.ontrack = event => {
      if (this.peers.get(remote.agent) !== peer || event.track.kind !== "audio" || peer.source) return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      // Chromium needs a playing media element to feed a remote stream to Web Audio.
      const sink = new Audio();
      sink.muted = true;
      sink.srcObject = stream;
      peer.sink = sink;
      peer.source = this.context.createMediaStreamSource(stream);
      peer.source.connect(gain);
      gain.connect(analyser);
      void sink.play().catch(() => { if (this.peers.get(remote.agent) === peer) this.playbackBlocked = true; });
    };
    this.peers.set(remote.agent, peer);
    this.applyLevels();
    return peer;
  }

  private failed(peer: Peer) {
    if (this.peers.get(peer.remote.agent) !== peer) return;
    this.negotiationErrors++;
    // Keep the failed attempt until the caller's retry interval elapses.
    peer.pc.close();
  }

  talking() {
    if (this.deafened || this.volume === 0) return [];
    return [...this.peers].filter(([, peer]) => peer.target > 0 && this.rms(peer) > 0.02).map(([agent]) => agent);
  }

  private rms(peer: Peer) {
    if (!peer.source) return 0;
    peer.analyser.getFloatTimeDomainData(this.samples);
    return Math.sqrt(this.samples.reduce((sum, value) => sum + value * value, 0) / this.samples.length);
  }

  async diagnostics() {
    const peers = await Promise.all([...this.peers.values()].filter(peer => peer.pc.connectionState === "connected")
      .map(async peer => {
        const stats = await peer.pc.getStats();
        let sent = 0, received = 0, bytesSent = 0, bytesReceived = 0;
        let selectedPair: string | undefined;
        let nominatedPair: string | undefined;
        const pairs = new Map<string, { localCandidateId: string; remoteCandidateId: string }>();
        const candidates = new Map<string, string>();
        stats.forEach(stat => {
          if (stat.type === "local-candidate" || stat.type === "remote-candidate") {
            if (["host", "srflx", "prflx", "relay"].includes(stat.candidateType))
              candidates.set(stat.id, stat.candidateType);
          }
          if (stat.type === "transport" && stat.selectedCandidatePairId) selectedPair = stat.selectedCandidatePairId;
          if (stat.type === "candidate-pair") {
            pairs.set(stat.id, stat);
            if (stat.nominated && stat.state === "succeeded") nominatedPair = stat.id;
          }
          if ((stat.kind ?? stat.mediaType) !== "audio") return;
          if (stat.type === "outbound-rtp") {
            sent += stat.packetsSent ?? 0;
            bytesSent += stat.bytesSent ?? 0;
          } else if (stat.type === "inbound-rtp") {
            received += stat.packetsReceived ?? 0;
            bytesReceived += stat.bytesReceived ?? 0;
          }
        });
        const pair = pairs.get(selectedPair ?? nominatedPair ?? "");
        return { sent, received, bytesSent, bytesReceived, establishmentMs: peer.connectedInMs,
          rms: this.rms(peer) * this.output.gain.value,
          localCandidate: pair && candidates.get(pair.localCandidateId) || null,
          remoteCandidate: pair && candidates.get(pair.remoteCandidateId) || null };

      }));
    const connections = [...this.peers.values()].map(peer => ({
      state: peer.pc.connectionState, ice: peer.pc.iceConnectionState, gathering: peer.pc.iceGatheringState,
      signalling: peer.pc.signalingState,
    }));
    return { peers, connections, discovered: this.roster.size, signalling: this.connected, mic: this.micOn, muted: this.muted,
      deafened: this.deafened, effectiveVolume: this.deafened ? 0 : this.volume,
      audioRunning: this.context.state === "running", negotiationErrors: this.negotiationErrors };
  }

  private closePeer(agent: string) {
    const peer = this.peers.get(agent);
    if (!peer) return;
    this.peers.delete(agent);
    peer.pc.close();
    peer.source?.disconnect();
    peer.gain.disconnect();
    if (peer.sink) {
      peer.sink.pause();
      peer.sink.srcObject = null;
    }
  }

  private disconnect() {
    const socket = this.socket;
    this.socket = null;
    this.self = null;
    this.expiresAt = Infinity;
    this.retryAt = performance.now() + 1250;
    this.roster.clear();
    for (const agent of this.peers.keys()) this.closePeer(agent);
    socket?.close();
  }

  stop() {
    this.stopped = true;
    this.stopMic();
    this.disconnect();
    void this.context.close().catch(() => {});
  }
}
