export const VOICE_PROTOCOL = "imposter-voice-v1";
export const VOICE_FRAME_LIMIT = 12_288;

const agent = /^uhCAk[A-Za-z0-9_-]{48}$/;
const lobby = /^uhCkk[A-Za-z0-9_-]{48}$/;
const id = /^[a-f0-9]{32}$/;

export type VoicePeer = { agent: string; session: string };
type Candidate = { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };
export type VoicePayload =
  | { kind: "offer"; sdp: string; restart: boolean }
  | { kind: "answer"; sdp: string }
  | { kind: "ice"; ice: Candidate };
export type VoiceSignal = VoicePayload & {
  k: "voice-signal";
  lobby: string;
  to: string;
  session: string;
  attempt: string;
};
export type RoutedVoiceSignal = VoiceSignal & { from: VoicePeer };

export function isVoicePeer(value: unknown): value is VoicePeer {
  if (!value || typeof value !== "object") return false;
  const peer = value as VoicePeer;
  return typeof peer.agent === "string" && agent.test(peer.agent) &&
    typeof peer.session === "string" && id.test(peer.session);
}

export function isVoiceSignal(value: unknown): value is VoiceSignal {
  if (!value || typeof value !== "object") return false;
  const message = value as VoiceSignal;
  if (message.k !== "voice-signal" || typeof message.lobby !== "string" || !lobby.test(message.lobby) ||
      typeof message.to !== "string" || !agent.test(message.to) ||
      typeof message.session !== "string" || !id.test(message.session) ||
      typeof message.attempt !== "string" || !id.test(message.attempt)) return false;
  const keyCount = Object.keys(value).length;
  if (keyCount !== (message.kind === "offer" ? 8 : 7)) return false;
  if (message.kind === "offer" || message.kind === "answer") {
    if (message.kind === "offer" && typeof message.restart !== "boolean") return false;
    if (typeof message.sdp !== "string" || message.sdp.length > 8192 || !message.sdp.startsWith("v=0\r\n") ||
        /[^\x20-\x7e\r\n]/.test(message.sdp)) return false;
    const media = message.sdp.split("\r\n").filter(line => line.startsWith("m="));
    return media.length === 1 && /^m=audio \d{1,5} UDP\/TLS\/RTP\/SAVPF /.test(media[0]);
  }
  if (message.kind !== "ice" || !message.ice || typeof message.ice !== "object" ||
      Object.keys(message.ice).length !== 3) return false;
  const { candidate, sdpMid, sdpMLineIndex } = message.ice;
  return typeof candidate === "string" && candidate.length <= 1024 && /^candidate:[\x20-\x7e]+$/.test(candidate) &&
    (sdpMid === null || typeof sdpMid === "string" && /^[\w-]{1,64}$/.test(sdpMid)) &&
    (sdpMLineIndex === null || sdpMLineIndex === 0) && (sdpMid !== null || sdpMLineIndex !== null);
}
