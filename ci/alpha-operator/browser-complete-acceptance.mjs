import assert from 'node:assert/strict';
import {callEmergencyMeeting, completeEngineTask, prepareMovement, walk} from './gameplay-checks.mjs';
import {denied, hash, native, observeLockdown, raw, tap} from '../sabotage/mixed-browser-sabotage.mjs';

const names = ['Map Host', 'Map Chrome', 'Map Chrome B', 'Map Firefox', 'Map Replacement'];
const spawns = [[1200, 200], [1120, 170], [1280, 170], [1060, 230]];
const firstSeats = [0, 1, 2, 3];
const secondSeats = [0, 1, 3, 4];

function audio(browser) {
  return browser.evaluate(() => new Promise(resolve => {
    const timeout = setTimeout(() => resolve(null), 3000);
    window.dispatchEvent(new CustomEvent('imposter:voice-diagnostics', {detail: view => {
      clearTimeout(timeout);
      resolve(view);
    }}));
  }));
}

function exactView(browser, lobby, commit, member) {
  return browser.evaluate(async ({lobby, commit, member}) => {
    const view = await window.holochain.callZome({
      zome_name: 'game', fn_name: 'get_authoritative_game_view', payload: {
        expected_lobby: Uint8Array.from(lobby),
        ...(commit ? {expected_role_commit: Uint8Array.from(commit)} : {}),
        ...(member ? {expected_recipient: Uint8Array.from(member.agent), expected_seat: member.seat} : {}),
      },
    });
    return JSON.parse(JSON.stringify(view, (_key, value) =>
      ArrayBuffer.isView(value) ? Array.from(value) : typeof value === 'bigint' ? value.toString() : value));
  }, {lobby: raw(lobby), commit: commit ? raw(commit) : null, member});
}

export async function acceptCompleteBrowserGameplay({agents, browsers, dna, step, until, voiceMeasurements}) {
  assert.equal(browsers.length, 5, 'The replacement must have its own installed HWC profile');
  assert.equal(new Set(agents).size, 5, 'Lair identities must be distinct');

  const host = browsers[0];
  const state = (index, lobby) => native(browsers[index], 'get_browser_game_state', raw(lobby));
  const player = (index, view) => view.players.find(row => hash(row.key) === agents[index]);
  const everybody = (round, check, timeout) => until(async () => {
    const views = await Promise.all(round.indexes.map(index => state(index, round.lobby)));
    return views.every(check) && views;
  }, timeout);
  const text = (index, id) => browsers[index].evaluate(id => document.getElementById(id).textContent, id);
  const move = (index, waypoints) => walk(browsers[index], names[index], until, waypoints, {localOnly: true});
  const position = (index, observed = index) => browsers[index].evaluate(name => {
    const point = window.gameplayObservedPoints?.[name];
    const map = document.getElementById('gameplay-map');
    if (point && !map.hidden) return [point[0], point[1] + 27.5];
    return null;
  }, names[observed]);

  async function pageAction(index, id, kind) {
    const browser = browsers[index];
    await browser.evaluate(() => { delete window.sabotageFixtureAction; });
    let retryAt = 0;
    const action = await until(async () => {
      const record = await browser.evaluate(() => window.sabotageFixtureAction);
      if (record) return record;
      if (Date.now() >= retryAt && await tap(browser, id, kind)) retryAt = Date.now() + 4000;
      return null;
    }, 90000);
    const address = hash(action);
    assert.match(address, /^uhCkk[A-Za-z0-9_-]{48}$/);
    return address;
  }

  async function openLobby(indexes, previous) {
    const kind = previous ? 'new' : 'create';
    const lobby = await pageAction(0, previous ? 'new-game' : 'create-lobby', kind);
    const code = await until(async () => {
      const view = await state(0, lobby);
      return view.phase === 'lobby' && view.players.length === 1 && view.code;
    });
    for (const [offset, index] of indexes.slice(1).entries()) {
      await until(async () => {
        const view = await state(index, lobby);
        return view.phase === 'lobby' && view.players.length === offset + 1 &&
          indexes.slice(0, offset + 1).every(member => player(member, view));
      });
      await browsers[index].evaluate(code => {
        const input = document.getElementById('room-code');
        input.value = code;
        input.dispatchEvent(new Event('input', {bubbles: true}));
      }, code);
      await pageAction(index, 'join-lobby', 'join');
    }
    await everybody({lobby, indexes}, view =>
      view.phase === 'lobby' && view.player_count === 4 && view.players.length === 4 &&
      indexes.every(index => player(index, view)));
    await Promise.all(indexes.map(index => until(async () => await text(index, 'active-code') === code)));
    return {lobby, code, indexes};
  }

  async function start(round) {
    const commit = await pageAction(0, 'start-round', 'start');
    const views = await everybody(round, view => view.phase === 'playing' && view.result == null &&
      view.tasks.length === 1 && view.task_target === 3 &&
      view.role_reveals.length === 0 && view.players.every(row => row.role == null) &&
      hash(view.browser_sabotage.lobby) === round.lobby && hash(view.browser_sabotage.role_commit) === commit);
    const seats = views[0].players.map(row => hash(row.key));
    const roots = await Promise.all(round.indexes.map(index => until(async () => {
      const verified = await exactView(browsers[index], round.lobby, commit, {
        agent: raw(agents[index]), seat: player(index, views[0]).seat,
      });
      if (verified.phase !== 'playing' || hash(verified.dna) !== dna ||
          hash(verified.host) !== agents[0] || hash(verified.lobby_action) !== round.lobby ||
          hash(verified.role_commit_action) !== commit) return null;
      assert.deepEqual(verified.seats.map(row => hash(row.agent)), seats);
      const root = Buffer.from(Object.values(verified.merkle_root)).toString('hex');
      assert.match(root, /^[a-f0-9]{64}$/);
      return root;
    })));
    assert.equal(new Set(roots).size, 1);
    const roles = await Promise.all(round.indexes.map(index => until(async () => {
      const role = await native(browsers[index], 'get_browser_lobby_role', raw(round.lobby));
      if (role !== 0 && role !== 1) return null;
      if (!(await text(index, 'my-role')).startsWith('Your verified role:')) return null;
      return {index, role};
    }, 180000)));
    const crew = roles.filter(row => row.role === 0).map(row => row.index);
    assert.equal(crew.length, 3, 'One native host opening and three verified HPKE guest receipts');
    const impostor = roles.find(row => row.role === 1).index;
    return {...round, commit, root: roots[0], crew, impostor,
      scope: {lobby: raw(round.lobby), role_commit: raw(commit)}};
  }

  async function enableVoice(index) {
    const browser = browsers[index];
    await until(() => browser.evaluate(() => !document.getElementById('browser-voice').hidden));
    if (!await audio(browser)) await browser.click('#voice-enable');
    await until(async () => {
      const view = await audio(browser);
      return view?.signalling && view.audioRunning;
    }, 30000);
  }

  async function microphone(index, active) {
    const browser = browsers[index];
    if ((await audio(browser)).mic !== active) await browser.click('#voice-microphone');
    await until(async () => (await audio(browser))?.mic === active, 15000);
  }

  async function waveform(index, accept, timeout = 15000) {
    const samples = [];
    return until(async () => {
      const view = await audio(browsers[index]);
      if (!view?.audioRunning || view.peers.length !== 3) return null;
      const peer = view.peers.reduce((loudest, current) => current.rms > loudest.rms ? current : loudest);
      if (!accept(peer.rms)) {
        samples.length = 0;
        return null;
      }
      samples.push(peer);
      if (samples.length < 3) return null;
      const first = samples.shift();
      const packetDelta = peer.received - first.received;
      if (packetDelta <= 0) return null;
      return {rms: Number(samples.concat(first).map(sample => sample.rms).sort((a, b) => a - b)[1].toFixed(5)),
        packetDelta, payloadBytes: peer.bytesReceived - first.bytesReceived};
    }, timeout);
  }

  function senderCount(index, count) {
    return until(() => browsers[index].evaluate(count => {
      const peers = window.gameplayVoiceConnections.filter(peer => peer.connectionState === 'connected');
      return peers.length === 3 &&
        peers.flatMap(peer => peer.getSenders()).filter(sender => sender.track?.kind === 'audio').length === count;
    }, count), 15000);
  }

  async function audible(index, peerCount) {
    const sample = () => until(async () => {
      const view = await audio(browsers[index]);
      return view?.signalling && view.audioRunning && view.peers.length === peerCount &&
        view.peers.some(peer => peer.rms > 0.004 && peer.received > 20) && view;
    }, 40000);
    const packets = view => view.peers.reduce((sum, peer) => sum + peer.received, 0);
    const before = packets(await sample());
    await until(async () => packets(await sample()) > before, 6000);
  }

  async function quiet(index, peerCount) {
    let samples = 0;
    await until(async () => {
      const view = await audio(browsers[index]);
      const silent = view?.signalling && view.audioRunning && view.peers.length === peerCount &&
        view.peers.every(peer => peer.rms < 0.001);
      samples = silent ? samples + 1 : 0;
      return samples === 3;
    }, 15000);
  }

  const sabotage = (round, action) => native(browsers[round.impostor], 'request_browser_sabotage', {round: round.scope, action});

  async function vote(round, living, seat, trigger) {
    const id = seat == null ? 'vote-skip' : 'vote-seat-' + seat;
    await Promise.all(living.map(index => until(() => tap(browsers[index], id), 45000)));
    return everybody(round, view => {
      const meeting = view.active_meeting;
      return meeting?.trigger === trigger && meeting.committed.length === living.length &&
        meeting.revealed.length === living.length && meeting.votes.length === living.length &&
        meeting.votes.every(vote => vote.choice === seat) &&
        (seat == null ? meeting.resolved?.kind === 'no_ejection' :
          meeting.resolved?.kind === 'ejected' && meeting.resolved.seat === seat);
    }, 75000);
  }

  await step('COMPLETE_INSTALLED_CHROMIUM_AND_FIREFOX_READY', async () => {
    await Promise.all(browsers.map(browser => browser.navigate('/browser-demo.html')));
    await Promise.all(browsers.map(browser => until(() => browser.evaluate(() =>
      window.holochain?.isWebConductor === true && document.getElementById('connection-state').dataset.status === 'ready'))));
    await Promise.all(browsers.map((browser, index) => prepareMovement(browser, names[index])));
    await Promise.all(browsers.map(browser => browser.evaluate(() => {
      const connections = [];
      const original = RTCPeerConnection.prototype.setRemoteDescription;
      RTCPeerConnection.prototype.setRemoteDescription = function (...args) {
        if (!connections.includes(this)) connections.push(this);
        return original.apply(this, args);
      };
      window.gameplayVoiceConnections = connections;
    })));
    await host.evaluate(() => { document.getElementById('player-count').value = '4'; });
  });

  const lobby = await step('COMPLETE_FIRST_FOUR_NATIVE_SEATS', () => openLobby(firstSeats));
  await step('COMPLETE_LOBBY_VOICE_REQUIRES_USER_CONSENT', async () => {
    for (const index of firstSeats) assert.equal(await audio(browsers[index]), null);
    await Promise.all(firstSeats.map(enableVoice));
    for (const index of firstSeats) assert.equal((await audio(browsers[index])).mic, false);
  });
  let first = await step('COMPLETE_FIRST_EXACT_COMMIT_AND_PRIVATE_ROLES', () => start(lobby));
  // Native role assignment is random. End a host-impostor draw by crew tasks
  // and redraw through a new native Lobby, as the guest kill fixture does.
  for (let attempt = 1; first.impostor === 0 && attempt < 8; attempt++) {
    const previous = first;
    first = await step('COMPLETE_GUEST_IMPOSTOR_REDRAW_' + attempt, async () => {
      await Promise.all(previous.crew.map(index => until(async () =>
        (await state(index, previous.lobby)).my_tasks_done.includes(0) ||
        !!await native(browsers[index], 'complete_browser_console', {lobby: raw(previous.lobby), task_id: 0}))));
      await everybody(previous, view => view.phase === 'ended' && view.result?.outcome === 'crew_win');
      return start(await openLobby(firstSeats, previous));
    });
  }
  assert.notEqual(first.impostor, 0, 'A guest must receive the verified native impostor role');
  await Promise.all(firstSeats.map(enableVoice));
  const {impostor} = first;
  const victim = first.crew.includes(3) ? 3 : first.crew.find(index => index !== 0);
  const [reporter, worker] = first.crew.filter(index => index !== victim);
  const living = firstSeats.filter(index => index !== victim);

  await step('COMPLETE_PHYSICAL_ENGINE_TASK_CONFIRMED_NATIVE', async () => {
    await until(() => position(worker));
    await completeEngineTask(browsers[worker], names[worker], until);
    await everybody(first, view => view.tasks_done === 1);
    assert.deepEqual((await state(worker, first.lobby)).my_tasks_done, [0]);
  });

  await step('COMPLETE_REAL_PROXIMITY_MEDIA_FOLLOWS_MOVEMENT', async () => {
    await Promise.all([
      move(victim, [[0, 1030], [1, 230]]),
      move(impostor, [[0, 1060], [1, 230]]),
    ]);
    await microphone(impostor, true);
    voiceMeasurements.near = await waveform(victim, rms => rms > 0.01);
    await move(impostor, [[0, 1140]]);
    voiceMeasurements.fading = await waveform(victim, rms => rms > 0.003 && rms < voiceMeasurements.near.rms * 0.85);
    await move(impostor, [[0, 1380]]);
    await quiet(victim, 3);
  });

  await step('COMPLETE_STATIC_WALL_AND_NATIVE_DOOR_CHANGE_DECODED_AUDIO', async () => {
    await Promise.all([
      move(victim, [[0, 1200], [1, 270]]),
      move(impostor, [[0, 1200], [1, 340]]),
      move(reporter, [[0, 1200], [1, 273]]),
    ]);
    const clear = await waveform(victim, rms => rms > 0.01);
    voiceMeasurements.openDoor = clear;
    await move(victim, [[1, 218]]);
    const clearAtDistance = await waveform(victim, rms => rms > 0.005 && rms < clear.rms * 0.85);
    voiceMeasurements.clearAtWallDistance = clearAtDistance;
    await move(victim, [[1, 270], [0, 1100]]);
    voiceMeasurements.wall = await waveform(victim, rms => rms > 0.001 && rms < clearAtDistance.rms * 0.55);
    await move(victim, [[0, 1200]]);
    await waveform(victim, rms => rms > clear.rms * 0.75);

    const browser = browsers[reporter];
    const door = await observeLockdown(browser, names[reporter]);
    await until(async () => (await door())?.closed === false);
    await sabotage(first, {kind: 'doors', room: 0});
    await until(async () => {
      const {doors, sampled_at_ms: sampled} = (await state(0, first.lobby)).browser_sabotage;
      return doors.some(door => door.room === 0 && Number(door.until_ms) - Number(sampled) > 1500) &&
        (await door())?.closed;
    }, 8000);
    await browser.holdKey('s', 450);
    const blocked = await door();
    assert(blocked?.closed && blocked.y >= 284 && blocked.y <= 290, 'Closed bridge door stops movement');
    voiceMeasurements.closedDoor = await waveform(victim, rms => rms > clear.rms * 0.12 && rms < clear.rms * 0.52, 6500);
    assert((await door())?.closed, 'The closed-door waveform must be sampled before reopening');
    await everybody(first, view => view.browser_sabotage.doors.length === 0, 15000);
    await until(async () => (await door())?.closed === false);
    voiceMeasurements.reopenedDoor = await waveform(victim, rms => rms > clear.rms * 0.75);
    await browser.holdKey('s', 450);
    assert((await door())?.y > 312, 'The same bridge doorway is traversable after expiration');
    await Promise.all([
      move(reporter, [[1, 230], [0, 1120]]),
      move(impostor, [[1, 230], [0, 1130]]),
      move(victim, [[1, 230], [0, 1030]]),
    ]);
    voiceMeasurements.beforeLights = await waveform(victim, rms => rms > 0.003);
  });

  await step('COMPLETE_NATIVE_LIGHTS_NARROW_LIVE_CREW_AUDIO', async () => {
    await sabotage(first, {kind: 'lights'});
    await everybody(first, view => Boolean(view.browser_sabotage.lights), 30000);
    await until(async () => (await text(victim, 'sabotage-warning')).includes('Lights out'));
    await quiet(victim, 3);
    await move(impostor, [[0, 1060]]);
    voiceMeasurements.lightsNearby = await waveform(victim, rms => rms > 0.004);
  });

  await step('COMPLETE_LIVE_VENT_OCCUPANCY_BLOCKS_PLAYBACK_UNTIL_EXIT', async () => {
    await move(impostor, [[0, 1000], [1, 252]]);
    await audible(victim, 3);
    await until(() => tap(browsers[impostor], 'use-vent'));
    await until(async () => (await text(impostor, 'use-vent')).startsWith('Leave maintenance'));
    await until(async () => await position(victim, impostor) === null);
    await quiet(victim, 3);
    await senderCount(impostor, 0);
    for (const destination of ['1', '0']) {
      await until(() => browsers[impostor].evaluate(destination => {
        const link = document.querySelector('#vent-links [data-vent="' + destination + '"]');
        if (!link) return false;
        link.click();
        return true;
      }, destination));
      await senderCount(impostor, 0);
      await quiet(victim, 3);
    }
    await until(() => tap(browsers[impostor], 'use-vent'));
    await until(async () => (await text(impostor, 'use-vent')).startsWith('Enter maintenance'));
    await audible(victim, 3);
  });

  const body = await step('COMPLETE_PHYSICAL_KILL_AND_NATIVE_DEATH', async () => {
    await move(impostor, [[0, 1050], [1, 230]]);
    await until(() => browsers[impostor].evaluate(name => {
      const kill = document.getElementById('kill-player');
      return !kill.hidden && !kill.disabled && kill.textContent.includes(name);
    }, names[victim]), 20000);
    assert(await tap(browsers[impostor], 'kill-player'));
    const views = await everybody(first, view => view.phase === 'playing' && player(victim, view)?.dead &&
      view.bodies.length === 1 && hash(view.bodies[0].key) === agents[victim], 45000);
    for (const view of views) assert.deepEqual(view.bodies, views[0].bodies);
    return views[0].bodies[0];
  });

  await step('COMPLETE_LIVING_AUDIO_REACHES_GHOST_BUT_GHOST_AUDIO_CANNOT_REACH_LIVING', async () => {
    await audible(victim, 3);
    await microphone(impostor, false);
    await microphone(victim, true);
    await senderCount(victim, 0);
    await Promise.all(living.map(index => quiet(index, 3)));
  });

  await step('COMPLETE_GHOST_CROSSES_WALL_AND_COMPLETES_NATIVE_TASK', async () => {
    await move(victim, [[1, 45]]);
    assert((await position(victim))[1] < 60, 'The ghost physically crossed the bridge wall');
    await completeEngineTask(browsers[victim], names[victim], until);
    await everybody(first, view => view.tasks_done === 2 && player(victim, view)?.dead);
    assert.deepEqual((await state(victim, first.lobby)).my_tasks_done, [0]);
  });

  const bodyMeeting = await step('COMPLETE_REPORT_CONSUMES_EXACT_BODY_AND_CANCELS_LIVE_CRISIS', async () => {
    await move(reporter, [[0, Number(body.at.x) + 12], [1, Number(body.at.y)]]);
    await move(impostor, [[0, 1000], [1, 252]]);
    await sabotage(first, {kind: 'crisis', crisis: 'nav_drift'});
    await everybody(first, view => view.browser_sabotage.crisis?.kind === 'nav_drift', 25000);
    await until(() => tap(browsers[impostor], 'use-vent'));
    await until(async () => (await text(impostor, 'use-vent')).startsWith('Leave maintenance'));
    await until(() => tap(browsers[reporter], 'report-body'));
    const views = await everybody(first, view => view.phase === 'meeting' &&
      view.active_meeting?.trigger === 'body_report' && view.bodies.length === 0 &&
      view.browser_sabotage.crisis == null && view.browser_sabotage.expired_crisis == null, 35000);
    const meeting = hash(views[0].active_meeting.meeting);
    assert(views.every(view => hash(view.active_meeting.meeting) === meeting));
    await denied(browsers[victim], 'browser_commit_vote', {
      lobby: first.scope.lobby, ballot: {meeting: raw(meeting), commitment: Array(32).fill(0)},
    });
    return meeting;
  });

  await step('COMPLETE_NATIVE_MEETING_VOICE_CLEARS_VENTS_AND_KEEPS_GHOST_SENDERS_DETACHED', async () => {
    await senderCount(victim, 0);
    await Promise.all(living.map(index => quiet(index, 3)));
    await microphone(impostor, true);
    await senderCount(impostor, 3);
    await Promise.all(firstSeats.filter(index => index !== impostor).map(index => audible(index, 3)));
    await microphone(impostor, false);
  });

  await step('COMPLETE_BODY_MEETING_NATIVE_SKIP_BALLOTS', async () => {
    await vote(first, living, null, 'body_report');
    await Promise.all(firstSeats.map(index => until(() => tap(browsers[index], 'meeting-back'))));
    await everybody(first, view => view.phase === 'playing' && view.bodies.length === 0);
    await until(() => browsers[impostor].evaluate(() => {
      const vent = document.getElementById('use-vent');
      return !vent.hidden && vent.textContent.startsWith('Enter maintenance') &&
        !document.getElementById('vent-links').childElementCount;
    }));
  });

  const result = await step('COMPLETE_PHYSICAL_EMERGENCY_BALLOTS_EJECT_IMPOSTOR', async () => {
    await callEmergencyMeeting(browsers[reporter], names[reporter], until);
    const views = await everybody(first, view =>
      view.phase === 'meeting' && view.active_meeting?.trigger === 'emergency');
    const meeting = hash(views[0].active_meeting.meeting);
    assert.notEqual(meeting, bodyMeeting);
    assert(views.every(view => hash(view.active_meeting.meeting) === meeting));
    const target = player(impostor, views[0]).seat;
    await vote(first, living, target, 'emergency');
    const final = await everybody(first, view => view.phase === 'ended' &&
      view.result?.outcome === 'crew_win' && view.result.tasks_done === 2 &&
      view.result.impostors_alive === 0 && view.result.crew_alive === 2 && player(impostor, view)?.dead, 75000);
    for (const view of final) assert.deepEqual(view.result, final[0].result);
    return final[0].result;
  });

  await step('COMPLETE_POST_GAME_GHOST_MICROPHONE_REACHES_ALL_SEATS', async () => {
    assert((await audio(browsers[victim])).mic);
    await senderCount(victim, 3);
    await Promise.all(living.map(index => audible(index, 3)));
  });

  const next = await step('COMPLETE_SECOND_LOBBY_REPLACES_GUEST_AND_RESETS_CONSENT', async () => {
    const second = await openLobby(secondSeats, first);
    assert.notEqual(second.lobby, first.lobby);
    assert.notEqual(second.code, first.code);
    const views = await everybody(second, view => view.phase === 'lobby' && !view.roles_dealt &&
      !view.result && !view.tasks_done && !view.tasks.length && !view.role_reveals.length &&
      view.players.every(row => !row.dead) && !player(2, view) && player(4, view));
    assert.equal(views[0].players.length, 4);
    for (const index of secondSeats) {
      assert.equal(await native(browsers[index], 'get_browser_lobby_role', raw(first.lobby)), null);
      assert.equal(await text(index, 'my-role'), 'No private role assigned.');
      assert.equal(await audio(browsers[index]), null);
      assert.equal(await position(index), null);
    }
    assert.equal((await exactView(host, second.lobby)).role_commit_action, null);
    await until(async () => {
      const previousGuest = await audio(browsers[2]);
      return previousGuest?.signalling && previousGuest.peers.length === 0 && previousGuest.discovered === 0;
    }, 20000);
    assert.equal(await text(2, 'active-code'), first.code);
    return second;
  });

  const second = await step('COMPLETE_SECOND_DISTINCT_ROLES_POSITIONS_AND_SABOTAGE', async () => {
    const current = await start(next);
    assert.notEqual(current.commit, first.commit);
    assert.notEqual(current.root, first.root);
    await everybody(current, view => {
      const {lights, comms, doors, crisis, expired_crisis: expired} = view.browser_sabotage;
      return view.phase === 'playing' && !view.tasks_done && !view.bodies.length &&
        view.players.every(row => !row.dead) && !lights && !comms && !doors.length && !crisis && !expired;
    });
    await Promise.all(current.indexes.map(async index => {
      const view = await state(index, current.lobby);
      const spawn = spawns[player(index, view).seat];
      await until(async () => {
        const point = await position(index);
        return point && Math.hypot(point[0] - spawn[0], point[1] - spawn[1]) < 8;
      });
      assert.equal(await position(index, 2), null);
    }));
    await until(() => browsers[current.impostor].evaluate(() => {
      const vent = document.getElementById('use-vent');
      return !vent.hidden && vent.textContent.startsWith('Enter maintenance') &&
        !document.getElementById('vent-links').childElementCount;
    }));
    assert.deepEqual((await state(0, first.lobby)).result, result);
    assert.equal((await exactView(host, first.lobby, first.commit)).phase, 'ended');
    return current;
  });

  await step('COMPLETE_REPLACEMENT_GUEST_LIVE_MEDIA_WITHOUT_OLD_AUDIO', async () => {
    await Promise.all(second.indexes.map(enableVoice));
    for (const index of second.indexes) assert.equal((await audio(browsers[index])).mic, false);
    await Promise.all([move(4, [[0, 1110], [1, 210]]), move(3, [[0, 1140], [1, 210]])]);
    await quiet(3, 3);
    await microphone(4, true);
    await audible(3, 3);
    assert.equal((await audio(browsers[2])).peers.length, 0);
  });
}
