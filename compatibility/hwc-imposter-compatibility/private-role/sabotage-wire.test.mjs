import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRecipientKey, rawPublicKey} from './hpke.mjs';
import {attestKey, makeSabotageRequest, openSabotageRequest, parseRoleFrame, toRoleFrame} from './wire.mjs';

const hash = (prefix, value) => Uint8Array.from([0x84, prefix, 0x24, ...value]);
const actionHash = value => hash(0x29, Array(36).fill(value));
const dna = hash(0x2d, Array(36).fill(9));

async function identity() {
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const pub = Array.from(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
  return {id: hash(0x20, [...pub, 0, 0, 0, 0]), sign: async (_, data) =>
    new Uint8Array(await crypto.subtle.sign('Ed25519', keys.privateKey, data))};
}

async function fixture() {
  const [host, sender, stranger, keys] = await Promise.all([identity(), identity(), identity(), createRecipientKey()]);
  const publicKey = await rawPublicKey(keys.publicKey);
  const now = Date.now();
  const lobby = actionHash(5), commit = actionHash(6);
  const attestation = await attestKey({dna, agent: host.id, epoch: 1, publicKey, sign: host.sign,
    now: now - 1000});
  const cellKey = {dna, agent: host.id, epoch: 1, keyId: attestation.keyId, publicKey,
    privateKey: keys.privateKey, attestation};
  const game = {lobby: {host: host.id, action: lobby}, commit: {action: commit, seats: [host.id, sender.id, stranger.id]}};
  const input = {dna, lobby, commit, sender: sender.id, recipient: host.id, seat: 1,
    attestation, sign: sender.sign, action: {kind: 'crisis', crisis: 'nav_drift'}, now};
  return {host, sender, stranger, input, opts: {cellKey, game, now}, packet: await makeSabotageRequest(input)};
}

test('sabotage envelope delivers only the exact signed command to its host', async () => {
  const {input, opts, packet} = await fixture();
  const wire = toRoleFrame(packet);
  assert.equal(wire.type, 'sabotage_request_v1');
  assert.equal(Buffer.from(wire.envelope.ciphertext, 'base64').length, 121);
  assert.equal(Object.hasOwn(wire.envelope, 'lobby'), false);
  assert.equal(Object.hasOwn(wire.envelope, 'action'), false);
  const result = await openSabotageRequest(parseRoleFrame(JSON.stringify(wire)), opts);
  assert.deepEqual(result.round, {lobby: input.lobby, role_commit: input.commit});
  assert.deepEqual(result.action, input.action);
  assert.deepEqual(result.sender, input.sender);
  assert.deepEqual(result.nonce, [...packet.messageId]);
  assert.equal(result.signature.length, 64);
  const next = await makeSabotageRequest(input);
  assert.notDeepEqual(toRoleFrame(next).envelope.ciphertext, wire.envelope.ciphertext);
  assert.notDeepEqual(next.messageId, packet.messageId);
});

test('sabotage frames reject wrong scope, identity, signature, recipient key and expiry', async () => {
  const {stranger, opts, packet, input} = await fixture();
  const wrongLobby = await makeSabotageRequest({...input, lobby: actionHash(7)});
  await assert.rejects(openSabotageRequest(wrongLobby, opts), /Lobby/);
  await assert.rejects(openSabotageRequest({...packet, commit: actionHash(2)}, opts), /scope/);
  await assert.rejects(openSabotageRequest({...packet, sender: stranger.id}, opts), /scope/);
  await assert.rejects(openSabotageRequest({...packet, signature: new Uint8Array(64)}, opts), /signature/);
  await assert.rejects(openSabotageRequest({...packet, operation: 'role_request_v1'}, opts), /scope/);
  await assert.rejects(openSabotageRequest({...packet, keyEpoch: 2}, opts), /key/);
  await assert.rejects(openSabotageRequest(packet, {...opts, now: packet.expiresAt}), /timestamp/);
  await assert.rejects(makeSabotageRequest({...input, sign: stranger.sign}), /signer/);
  await assert.rejects(makeSabotageRequest({...input, action: {kind: 'doors', room: 14}}), /unsupported/);
  await assert.rejects(makeSabotageRequest({...input, action: {kind: 'crisis', crisis: 'other'}}), /unsupported/);
});
