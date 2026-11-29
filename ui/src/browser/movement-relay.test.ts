import assert from "node:assert/strict";
import { serveMovement } from "./movement-server.js";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { MOVEMENT_PATH, movementChallenge, movementDigest } from "./movement-wire.js";

const origin = "https://game.example.test";
const dna = "u" + Buffer.concat([Buffer.from("842d24", "hex"), randomBytes(36)]).toString("base64url");
function identity() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const agent = "u" + Buffer.concat([Buffer.from("842024", "hex"), raw, randomBytes(4)]).toString("base64url");
  return { agent, privateKey };
}

test("movement relay binds coordinates to a signed agent and rejects replay and invalid coordinates", { timeout: 12000 }, async (t) => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  if (!address || typeof address === "string") throw Error("Missing loopback test port");
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const lobby = "u" + Buffer.concat([Buffer.from("842924", "hex"), randomBytes(36)]).toString("base64url");
  const seats = new Set<string>();
  const relay = serveMovement(origin, address.port, {
    canChat: async () => true, admitted: () => true, seated: async (round, agent) => round === lobby && seats.has(agent),
  });
  const sockets: WebSocket[] = [];
  t.after(() => {
    for (const socket of sockets) socket.terminate();
    relay.close();
  });
  const http = `http://127.0.0.1:${address.port}`;
  for (let tries = 0; ; tries++) {
    try {
      assert.equal((await fetch(http)).status, 404);
      break;
    } catch (error) {
      if (tries >= 60) throw error;
      await delay(100);
    }
  }
  const url = http.replace("http:", "ws:") + MOVEMENT_PATH;
  async function open() {
    const socket = new WebSocket(url, { origin });
    sockets.push(socket);
    const [frame] = await once(socket, "message");
    const { nonce } = JSON.parse(frame.toString());
    assert.match(nonce, /^[a-f0-9]{64}$/);
    return { socket, nonce };
  }
  async function connect(user: ReturnType<typeof identity>) {
    const { socket, nonce } = await open();
    const digest = await movementDigest(movementChallenge(origin, dna, lobby, user.agent, nonce));
    const proof = { dna, lobby, agent: user.agent, signature: sign(null, digest, user.privateKey).toString("base64") };
    const ack = once(socket, "message");
    socket.send(JSON.stringify(proof));
    assert.deepEqual(JSON.parse((await ack)[0].toString()), { ready: true });
    return { socket, proof };
  }
  const alice = identity();
  const bob = identity();
  seats.add(alice.agent);
  seats.add(bob.agent);
  const { socket: sender, proof } = await connect(alice);
  const { socket: recipient } = await connect(bob);
  const updates = once(recipient, "message");
  sender.send(JSON.stringify([1200, 200]));
  assert.deepEqual(JSON.parse((await updates)[0].toString()), [alice.agent, 1200, 200]);
  await delay(60);
  const hidden = once(recipient, "message");
  sender.send(JSON.stringify([1000, 260, true]));
  assert.deepEqual(JSON.parse((await hidden)[0].toString()), [alice.agent, 1000, 260, true]);
  const chat = { k: "chat", id: "0123456789abcdef", meeting: "lobby:" + lobby, text: "Hello!" };
  const incoming = once(recipient, "message");
  sender.send(JSON.stringify(chat));
  const received = JSON.parse((await incoming)[0].toString());
  assert.equal(typeof received.t, "number");
  assert.deepEqual({ ...received, t: undefined }, { ...chat, hc: alice.agent, t: undefined });

  const { socket: replay } = await open();
  const rejected = once(replay, "close");
  replay.send(JSON.stringify(proof));
  assert.equal((await rejected)[0], 1008);

  const badPosition = once(sender, "close");
  sender.send(JSON.stringify([0, 200]));
  assert.equal((await badPosition)[0], 1008);
  const resumed = await connect(alice);
  const next = once(recipient, "message");
  resumed.socket.send(JSON.stringify([1200, 210]));
  assert.deepEqual(JSON.parse((await next)[0].toString()), [alice.agent, 1200, 210]);
  const spoof = once(resumed.socket, "close");
  resumed.socket.send(JSON.stringify({ ...chat, hc: bob.agent }));
  assert.equal((await spoof)[0], 1008);
});
