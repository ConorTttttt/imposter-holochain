import { createHmac, randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import { isVoiceSignal, type VoicePeer } from "./voice-wire.js";

export function voiceIceConfiguration() {
  function urls(variable: string, scheme: RegExp) {
    const values = (process.env[variable] ?? "").split(",").map(url => url.trim()).filter(Boolean);
    if (values.length > 8 || values.some(url => !scheme.test(url) || url.length > 256))
      throw Error("Invalid " + variable);
    return values;
  }
  const stun = urls("IMPOSTER_VOICE_STUN", /^stuns?:[^\s@/]+$/);
  const turn = urls("IMPOSTER_VOICE_TURN", /^turns?:[^\s@/]+$/);
  const secret = process.env.IMPOSTER_VOICE_TURN_SECRET;
  const policy = process.env.IMPOSTER_VOICE_ICE_POLICY ?? "all";
  if ((turn.length && (!secret || secret.length < 32)) ||
      (policy !== "all" && (policy !== "relay" || !turn.length))) throw Error("Invalid voice TURN configuration");

  return (session: string): { iceServers: RTCIceServer[]; iceTransportPolicy: RTCIceTransportPolicy; expiresAt?: number } => {
    const iceServers: RTCIceServer[] = stun.length ? [{ urls: stun }] : [];
    if (!turn.length || !secret) return { iceServers, iceTransportPolicy: policy };
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const username = expires + ":" + session;
    iceServers.push({ urls: turn, username, credential: createHmac("sha1", secret).update(username).digest("base64") });
    return { iceServers, iceTransportPolicy: policy, expiresAt: expires * 1000 };
  };
}

type Member = VoicePeer & { socket: WebSocket; admitted: () => boolean };
export function voiceRelay(ice = voiceIceConfiguration()) {
  const rooms = new Map<string, Map<string, Member>>();
  return (socket: WebSocket, dna: string, lobby: string, agent: string, admitted: () => boolean) => {
    const key = JSON.stringify([dna, lobby]);
    const room = rooms.get(key) ?? new Map<string, Member>();
    if (room.has(agent) || room.size >= 12) return socket.close(1013);
    const session = randomBytes(16).toString("hex");
    const member = { agent, session, socket, admitted };
    rooms.set(key, room);
    room.set(agent, member);

    function send(peer: Member, message: object) {
      if (!peer.admitted()) return peer.socket.close(1008);
      if (peer.socket.readyState !== WebSocket.OPEN) return;
      if (peer.socket.bufferedAmount >= 32_768) return peer.socket.close(1013);
      peer.socket.send(JSON.stringify(message));
    }

    function discover() {
      const peers = [...room.values()].filter(peer => peer.socket.readyState === WebSocket.OPEN && peer.admitted())
        .map(({ agent, session }) => ({ agent, session }));
      for (const peer of room.values()) send(peer, { k: "voice-peers", lobby, peers });
    }

    let budget = 96;
    let last = Date.now();
    socket.on("close", () => {
      room.delete(agent);
      if (room.size) discover();
      else rooms.delete(key);
    });
    send(member, { ready: true, lobby, session, ...ice(session) });
    discover();

    return (packet: unknown) => {
      if (!isVoiceSignal(packet) || packet.lobby !== lobby || packet.to === agent) return socket.close(1008);
      const now = Date.now();
      budget = Math.min(96, budget + Math.max(0, now - last) * 0.024);
      last = now;
      if (budget < 1) return socket.close(1008);
      budget--;
      const target = room.get(packet.to);
      // A recipient can leave or reconnect between discovery and dispatch.
      if (target?.session !== packet.session) return;
      send(target, { ...packet, from: { agent, session } });
    };
  };
}
