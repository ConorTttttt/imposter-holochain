import assert from 'node:assert/strict';
import {names, prepareMovement, walk} from '../alpha-operator/gameplay-checks.mjs';

const participants = [0, 1, 3];
export const raw = value => Array.from(Buffer.from(value.slice(1), 'base64url'));
export const hash = value => 'u' + Buffer.from(Object.values(value)).toString('base64url');
// Waypoints use the centres of the actual map doors, keeping the avatar
// clear of the benches and engine machinery.
const bridgeToComms = [[0, 1200], [1, 465]];
const commsToSecurity = [[0, 1240], [1, 900], [0, 1060], [1, 1250],
  [0, 1120], [1, 1410], [0, 850], [1, 1480], [0, 500]];
const securityToComms = [[0, 850], [1, 1410], [0, 1120], [1, 1250],
  [0, 1060], [1, 900], [0, 1240], [1, 465]];
const commsToLifeSupport = [[1, 470], [0, 1930], [1, 720], [0, 2040]];

function game(browser, fn, payload = null) {
  return browser.evaluate(async ({fn, payload}) => {
    if (Array.isArray(payload)) payload = Uint8Array.from(payload);
    for (const field of ['start', 'lobby', 'previous_lobby', 'role_commit', 'death', 'ballot']) {
      if (Array.isArray(payload?.[field])) payload[field] = Uint8Array.from(payload[field]);
    }
    if (Array.isArray(payload?.ballot?.meeting)) payload.ballot.meeting = Uint8Array.from(payload.ballot.meeting);
    if (payload?.round) {
      payload.round.lobby = Uint8Array.from(payload.round.lobby);
      payload.round.role_commit = Uint8Array.from(payload.round.role_commit);
    }
    try {
      const value = await window.holochain.callZome({zome_name: 'game', fn_name: fn, payload});
      return {value: JSON.parse(JSON.stringify(value ?? null, (_key, item) =>
        ArrayBuffer.isView(item) ? [...item] : typeof item === 'bigint' ? item.toString() : item))};
    } catch (error) {
      return {error: String(error?.message ?? error)};
    }
  }, {fn, payload});
}

export async function native(browser, fn, payload) {
  const result = await game(browser, fn, payload);
  assert.equal(result.error, undefined);
  return result.value;
}

export async function denied(browser, fn, payload) {
  assert.equal(typeof (await game(browser, fn, payload)).error, 'string');
}

export function tap(browser, id, kind = null) {
  return browser.evaluate(({id, kind}) => {
    const button = document.getElementById(id);
    if (!button || button.hidden || button.disabled) return false;
    if (kind) {
      delete window.sabotageFixtureAction;
      if (window.sabotageFixtureListener) {
        window.removeEventListener('imposter:action', window.sabotageFixtureListener);
      }
      const receive = event => {
        if (event.detail.kind !== kind) return;
        window.removeEventListener('imposter:action', receive);
        delete window.sabotageFixtureListener;
        window.sabotageFixtureAction = Object.values(kind === 'start' ? event.detail.record.role_commit :
          event.detail.record.signed_action.hashed.hash);
      };
      window.sabotageFixtureListener = receive;
      window.addEventListener('imposter:action', receive);
    }
    button.click();
    return true;
  }, {id, kind});
}

export async function observeLockdown(browser, label) {
  await browser.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const clearRect = proto.clearRect;
    const stroke = proto.stroke;
    const map = document.querySelector('#gameplay-map canvas');
    proto.clearRect = function (...args) {
      if (this.canvas === map) window.sabotageDoorDrawn = false;
      return clearRect.apply(this, args);
    };
    proto.stroke = function (...args) {
      if (this.canvas === map && this.strokeStyle === '#ff6b52' && this.lineWidth === 4) {
        window.sabotageDoorDrawn = true;
      }
      return stroke.apply(this, args);
    };
  });
  return () => browser.evaluate(name => {
    const point = window.gameplayObservedPoints[name];
    let projection = null;
    window.dispatchEvent(new CustomEvent('imposter:lockdown-diagnostics', {detail: {
      from: {x: 1200, y: 273}, to: {x: 1200, y: 315}, report: sample => { projection = sample; },
    }}));
    return point && {x: point[0], y: point[1] + 27.5, closed: window.sabotageDoorDrawn, projection};
  }, label);
}

export async function checkLockdown({prefix, step, until, browser, label, approach, activate, state, every, round}) {
  const checkpoint = (name, check) => step(`${prefix}_${name}`, check);
  const observe = await checkpoint('PLAYER_AT_DOOR', async () => {
    await approach();
    const sample = await observeLockdown(browser, label);
    await until(async () => (await sample())?.closed === false);
    return sample;
  });
  const liveDoor = view => view.browser_sabotage?.doors.find(door => door.room === 0);
  const activated = await checkpoint('NATIVE_ACTIVATION', async () => {
    await activate();
    return until(async () => {
      const view = await state();
      return liveDoor(view) && view.browser_sabotage;
    }, 8000);
  });
  const deadline = Number(activated.doors.find(door => door.room === 0).until_ms);
  const cooldown = Number(activated.doors_ready_at_ms);
  await checkpoint('NATIVE_DEADLINE', async () => {
    assert.equal(hash(activated.lobby), round.lobby);
    assert.equal(hash(activated.role_commit), round.commit);
    const remaining = deadline - Number(activated.sampled_at_ms);
    assert(remaining > 0 && remaining <= 10000, 'The native sample must be inside the ten-second closure');
    assert.equal(cooldown - deadline, 30000);
    console.log(`${prefix}_NATIVE_REMAINING_MS=${remaining}`);
  });
  const seen = await checkpoint('BROWSER_EXACT_START', () => until(async () => {
    const sample = await observe();
    const projection = sample?.projection;
    return projection?.lobby === round.lobby && projection.roleCommit === round.commit &&
      projection.doors.some(door => door.room === 0 && Number(door.until_ms) === deadline) && sample;
  }, 8000));
  const remaining = deadline - seen.projection.nativeNow;
  console.log(`${prefix}_BROWSER_REMAINING_MS=${Math.round(remaining)}`);
  await checkpoint('CLOSED_DOOR_PAINTED', async () => assert.equal(seen.closed, true));
  await checkpoint('CLOSED_GEOMETRY_OCCLUDES', async () => assert.equal(seen.projection.occluded, true));
  await checkpoint('LIVING_PLAYER_BLOCKED', async () => {
    await browser.evaluate(() => document.querySelector('#gameplay-map canvas').focus());
    await browser.holdKey('s', 450);
    const blocked = await observe();
    assert(blocked?.closed && blocked.y >= 284 && blocked.y <= 290 && Math.abs(blocked.x - 1200) <= 8,
      'The living player must stop at the still-closed bridge door');
  });
  await checkpoint('NATIVE_DEADLINE_EXPIRED', () => every(({browser_sabotage: snapshot}) =>
    snapshot?.doors.length === 0 && Number(snapshot.sampled_at_ms) >= deadline &&
    Number(snapshot.doors_ready_at_ms) === cooldown, 15000));
  const opened = await checkpoint('OPEN_DOOR_PAINTED', () => until(async () => {
    const sample = await observe();
    return sample?.closed === false && sample.projection?.nativeNow >= deadline && sample;
  }, 8000));
  await checkpoint('OPEN_GEOMETRY_CLEARS', async () => assert.equal(opened.projection.occluded, false));
  await checkpoint('LIVING_PLAYER_TRAVERSES', async () => {
    await browser.holdKey('s', 450);
    const crossed = await observe();
    assert(crossed?.closed === false && crossed.y > 312, 'The living player must cross the reopened bridge door');
  });
}

export async function acceptBrowserSabotage({agents, browsers, step, until, reconnect}) {
  const [host] = browsers;
  const state = (index, lobby) => native(browsers[index], 'get_browser_game_state', raw(lobby));
  const every = (lobby, check, timeout) => until(async () => {
    const states = await Promise.all(participants.map(index => state(index, lobby)));
    return states.every(check) && states;
  }, timeout);
  const event = async (browser, id, kind) => {
    await browser.evaluate(() => { delete window.sabotageFixtureAction; });
    let attempted = false;
    const result = await until(async () => {
      if (attempted) {
        const response = await browser.evaluate(() => {
          const notice = document.getElementById('notice');
          return {record: window.sabotageFixtureAction, error: notice.dataset.error === 'true' ? notice.textContent : null};
        });
        if (response.record) return response;
        if (!response.error) return false;
        // Reading by Lobby action does not prove that the independent code
        // index or all its targets are visible to this guest's authority yet.
        // A rejected join can retry the same code and reuses its native seat.
        if (kind !== 'join' || !/Lobby not found yet|indexed action is not native Valid/.test(response.error)) {
          return response;
        }
      }
      attempted = await tap(browser, id, kind) || attempted;
      return false;
    });
    assert.equal(result.error, null, `The browser rejected ${kind}`);
    const action = hash(result.record);
    assert.match(action, /^uhCkk[A-Za-z0-9_-]{48}$/);
    return action;
  };

  async function startRound(previous, prefix) {
    const checkpoint = (name, check) => step(`SABOTAGE_${prefix}_${name}`, check);
    const selected = async (index, lobby) => {
      const current = await native(browsers[index], 'get_selected_browser_lobby', null);
      return current != null && hash(current) === lobby;
    };
    function seated(snapshot, count) {
      return snapshot.phase === 'lobby' && snapshot.player_count === participants.length &&
        snapshot.players.length === count && participants.slice(0, count).every(index =>
          snapshot.players.some(player => hash(player.key) === agents[index]));
    }
    const {lobby, code} = await checkpoint('LOBBY_SELECTED', async () => {
      const lobby = await event(host, previous ? 'new-game' : 'create-lobby', previous ? 'new' : 'create');
      await until(() => selected(0, lobby));
      const code = await until(async () => {
        const snapshot = await state(0, lobby);
        return seated(snapshot, 1) && snapshot.code;
      });
      return {lobby, code};
    });
    for (const [offset, index] of participants.slice(1).entries()) {
      await checkpoint(index === 3 ? 'FIREFOX_JOIN' : 'CHROMIUM_JOIN', async () => {
        const browser = browsers[index];
        await until(async () => seated(await state(index, lobby), offset + 1));
        await browser.evaluate(code => {
          const input = document.getElementById('room-code');
          input.value = code;
          input.dispatchEvent(new Event('input', {bubbles: true}));
        }, code);
        await event(browser, 'join-lobby', 'join');
        await until(() => selected(index, lobby));
      });
    }
    await checkpoint('LOBBY_SEATS', async () => {
      await every(lobby, snapshot => seated(snapshot, participants.length));
      await Promise.all(participants.map(index => until(() => browsers[index].evaluate(code =>
        document.getElementById('active-code').textContent === code, code))));
    });
    const commit = await checkpoint('ROUND_NATIVE_COMMIT', async () => {
      const commit = await event(host, 'start-round', 'start');
      await every(lobby, snapshot => snapshot.phase === 'playing' && !snapshot.result && snapshot.tasks.length &&
        hash(snapshot.browser_sabotage.lobby) === lobby && hash(snapshot.browser_sabotage.role_commit) === commit);
      return commit;
    });
    const roles = await checkpoint('ROUND_PRIVATE_ROLES', async () => {
      const verified = await Promise.all(participants.map(index => until(async () => {
        const role = await native(browsers[index], 'get_browser_lobby_role', raw(lobby));
        return role === 0 || role === 1 ? {index, role} : null;
      })));
      assert.equal(verified.filter(row => row.role === 1).length, 1);
      return verified;
    });
    return {lobby, commit, impostor: roles.find(row => row.role === 1).index,
      crew: roles.filter(row => row.role === 0).map(row => row.index),
      scope: {lobby: raw(lobby), role_commit: raw(commit)}};
  }

  async function request(round, action, index = round.impostor) {
    return native(browsers[index], 'request_browser_sabotage', {round: round.scope, action});
  }
  async function uiRequest(round, label, room) {
    const browser = browsers[round.impostor];
    await until(() => tap(browser, 'open-sabotage'));
    return until(() => browser.evaluate(({label, room}) => {
      const menu = document.getElementById('sabotage-menu');
      if (room != null) menu.querySelector('select').value = String(room);
      const control = [...menu.querySelectorAll('.actions button')].find(button => button.textContent === label);
      if (!menu.open || !control || control.disabled) return false;
      control.click();
      return true;
    }, {label, room}), 8000);
  }
  function walkTo(index, waypoints) {
    return walk(browsers[index], names[participants.indexOf(index)], until, waypoints);
  }
  async function holdRepair(index, duration = 3300) {
    const browser = browsers[index];
    await until(() => browser.evaluate(() => {
      const button = document.getElementById('use-repair');
      return !button.hidden && !button.disabled;
    }), 10000);
    await browser.holdKey('e', duration);
  }
  await step('SABOTAGE_INSTALLED_CHROMIUM_AND_FIREFOX', async () => {
    await Promise.all(browsers.map(browser => browser.navigate('/browser-demo.html')));
    await Promise.all(browsers.map(browser => until(() => browser.evaluate(() =>
      document.getElementById('connection-state').dataset.status === 'ready'))));
    await Promise.all(participants.map((index, i) => prepareMovement(browsers[index], names[i])));
  });
  const round = await step('SABOTAGE_GUEST_IMPOSTOR_ROLE_VERIFIED', async () => {
    let previous;
    for (let attempt = 0; attempt < 8; attempt++) {
      const current = await startRound(previous, attempt === 0 ? 'INITIAL' : `REDEAL_${attempt}`);
      if (current.impostor !== 0) return current;
      // Role assignment is genuine. End any host-impostor warm-up using ordinary tasks.
      await step('SABOTAGE_HOST_IMPOSTOR_WARMUP_COMPLETED', async () => {
        await Promise.all(current.crew.map(index => native(browsers[index], 'complete_browser_console',
          {lobby: current.scope.lobby, task_id: 0})));
        await every(current.lobby, snapshot => snapshot.result?.outcome === 'crew_win');
      });
      previous = current;
    }
    throw Error('Fixture never dealt an impostor role to a guest');
  });

  await step('SABOTAGE_WRONG_ROLE_IDENTITY_AND_SCOPE_DENIED', async () => {
    const input = {round: round.scope, action: {kind: 'lights'}};
    await denied(browsers[round.crew[0]], 'request_browser_sabotage', input);
    await denied(browsers[2], 'request_browser_sabotage', input);
    await denied(host, 'start_local_browser_sabotage', input);
    await denied(host, 'apply_browser_sabotage', input);
    await denied(browsers[round.impostor], 'request_browser_sabotage', {...input,
      round: {...round.scope, role_commit: round.scope.lobby}});
    await denied(browsers[round.impostor], 'request_browser_sabotage', {...input,
      action: {kind: 'doors', room: 255}});

  });

  await Promise.all(participants.map(index => browsers[index].evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype, draw = proto.createRadialGradient;
    proto.createRadialGradient = function(...args) {
      if (this.canvas.closest('#gameplay-map')) window.sabotageVisionRadius = args[5];
      return draw.apply(this, args);
    };
  })));
  await step('SABOTAGE_LIGHTS_REQUEST_SENT', async () => {
    await until(async () => (await request(round, {kind: 'lights'}))?.sent === true, 25000);
  });
  const start = await step('SABOTAGE_LIGHTS_NATIVE_STATE', async () => {
    const [snapshot] = await every(round.lobby, view => Boolean(view.browser_sabotage.lights), 30000);
    assert.equal(Object.hasOwn(snapshot.browser_sabotage, 'sender'), false);
    return snapshot.browser_sabotage.lights;
  });
  await step('SABOTAGE_LIGHTS_BOTH_BROWSER_VISION', async () => {
    for (const index of participants) {
      await until(() => browsers[index].evaluate(radius =>
        document.getElementById('sabotage-warning').textContent.includes('Lights out') &&
        window.sabotageVisionRadius === radius, index === round.impostor ? 220 : 60), 25000);
    }
  });
  const commsWalker = round.crew.find(index => index !== 0);
  await step('SABOTAGE_LIGHTS_INSTALLED_EXTENSION_AUTHORIZATION', async () => {
    await denied(browsers[2], 'repair_browser_sabotage', {round: round.scope, start, panel: 0});
    await denied(host, 'repair_browser_sabotage', {round: round.scope, start, panel: 1});
  });
  await step('SABOTAGE_ELECTRICAL_CONSOLE_KEYBOARD_REPAIR', async () => {
    await walkTo(commsWalker, [...bridgeToComms, ...commsToSecurity,
      [1, 1720], [0, 420], [1, 2040], [0, 300]]);
    await holdRepair(commsWalker);
    await every(round.lobby, view => !view.browser_sabotage.lights, 30000);
  });
  await step('SABOTAGE_DUPLICATE_REPAIR_INSTALLED_EXTENSION_DENIAL', async () => {
    await denied(host, 'repair_browser_sabotage', {round: round.scope, start, panel: 0});
  });
  await step('SABOTAGE_COMMUNICATIONS_CONSOLE_REACHABLE', async () => {
    await walkTo(commsWalker, [[0, 420], [1, 1720], [0, 500], [1, 1480],
      ...securityToComms, [0, 1420], [1, 425]]);
  });
  await step('SABOTAGE_COMMUNICATIONS_UI_AND_STATE', async () => {
    await uiRequest(round, 'Disrupt communications');
    await every(round.lobby, view => Boolean(view.browser_sabotage.comms), 30000);
    for (const index of participants) await until(() => browsers[index].evaluate(() =>
      document.getElementById('task-progress').hidden && !document.getElementById('console-tasks').children.length), 15000);
  });
  await step('SABOTAGE_COMMUNICATIONS_KEYBOARD_REPAIR', async () => {
    await holdRepair(commsWalker);
    await every(round.lobby, view => !view.browser_sabotage.comms, 30000);
    for (const index of participants) await until(() => browsers[index].evaluate(() => !document.getElementById('task-progress').hidden), 15000);
  });

  await step('SABOTAGE_LOCKDOWN_COLLISION_AND_REOPEN', async () => {
    await checkLockdown({prefix: 'SABOTAGE_LOCKDOWN', step, until, browser: host, label: names[0], round,
      approach: () => walk(host, names[0], until, [[0, 1200], [1, 273]]),
      activate: () => uiRequest(round, 'Lock room', 0), state: () => state(0, round.lobby),
      every: (check, timeout) => every(round.lobby, check, timeout),
    });
  });

  async function activeCrisis(kind) {
    await request(round, {kind: 'crisis', crisis: kind});
    const [view] = await every(round.lobby, item => item.browser_sabotage.crisis?.kind === kind, 35000);
    return view.browser_sabotage.crisis;
  }
  async function readyForCrisis() {
    await every(round.lobby, ({browser_sabotage: s}) => !s.crisis && s.crisis_ready_at_ms <= s.sampled_at_ms, 45000);
  }

  const [west, east] = round.crew;
  await step('SABOTAGE_REACTOR_TWO_KEYBOARD_CONSOLES', async () => {
    await Promise.all([
      walkTo(west, [[1, 465], ...commsToSecurity, [1, 1720], [0, 270]]),
      walkTo(east, [[1, 465], ...commsToSecurity, [1, 1720], [0, 650], [1, 1900], [0, 735]]),
    ]);
    await activeCrisis('reactor');
    await denied(host, 'press_browser_emergency', round.scope.lobby);
    await request(round, {kind: 'crisis', crisis: 'nav_drift'}).catch(() => {});
    assert.equal((await state(0, round.lobby)).browser_sabotage.crisis.kind, 'reactor');
    assert.ok((await state(0, round.lobby)).browser_sabotage.expired_crisis == null);
    await Promise.all([holdRepair(west, 6500), holdRepair(east, 6500)]);
    await every(round.lobby, item => !item.browser_sabotage.crisis && !item.browser_sabotage.expired_crisis);
  });

  await step('SABOTAGE_LIFE_SUPPORT_TWO_KEYBOARD_TERMINALS', async () => {
    await Promise.all([
      walkTo(west, [[0, 500], [1, 1530], [0, 380]]),
      walkTo(east, [[1, 1720], [0, 500], [1, 1480], ...securityToComms, ...commsToLifeSupport]),
    ]);
    await readyForCrisis();
    const {start} = await activeCrisis('life_support');
    await holdRepair(east);
    await every(round.lobby, item => item.browser_sabotage.crisis?.panels[0]);
    await denied(host, 'repair_browser_sabotage', {round: round.scope, start, panel: 0});
    await holdRepair(west);
    await every(round.lobby, item => !item.browser_sabotage.crisis && !item.browser_sabotage.expired_crisis);
  });

  await step('SABOTAGE_NAV_DRIFT_THREE_KEYBOARD_TERMINALS', async () => {
    await Promise.all([
      walkTo(west, [[0, 500], [1, 1480], ...securityToComms,
        [0, 1200], [1, 110], [0, 1380]]),
      walkTo(east, [[0, 1930], [1, 520], [0, 1830]]),
    ]);
    await readyForCrisis();
    await activeCrisis('nav_drift');
    await Promise.all([holdRepair(west), holdRepair(east)]);
    await every(round.lobby, item => item.browser_sabotage.crisis?.panels[0] &&
      item.browser_sabotage.crisis.panels[2]);
    await walkTo(west, [[0, 1200], [1, 450], [0, 610], [1, 530]]);
    await holdRepair(west);
    await every(round.lobby, item => !item.browser_sabotage.crisis && !item.browser_sabotage.expired_crisis);
  });

  const expired = await step('SABOTAGE_NATIVE_DEADLINE_AND_IMPOSTOR_VICTORY', async () => {
    await readyForCrisis();
    const {start} = await activeCrisis('life_support');
    assert.equal(await native(host, 'finish_browser_round', round.scope.lobby), null);
    const results = await every(round.lobby, item => item.phase === 'ended' &&
      item.result?.outcome === 'impostors_win' && item.result.meltdown === 'life_support', 75000);
    await denied(browsers[round.impostor], 'request_browser_sabotage', {round: round.scope, action: {kind: 'lights'}});
    return {start, result: results[0].result};
  });
  const fresh = await step('SABOTAGE_FRESH_ROUND_ISOLATION_AND_RESULT_HISTORY', async () => {
    const next = await startRound(round, 'FRESH');
    await step('SABOTAGE_FRESH_ROUND_EMPTY_PROJECTION', async () => {
      assert.notEqual(next.lobby, round.lobby);
      assert.notEqual(next.commit, round.commit);
      await every(next.lobby, ({browser_sabotage: s}) => s.lights == null && s.comms == null &&
        s.doors.length === 0 && s.crisis == null && s.expired_crisis == null && s.crisis_ready_at_ms === 0 &&
        s.doors_ready_at_ms === 0 && s.lights_ready_at_ms === 0 && s.comms_ready_at_ms === 0);
    });
    await step('SABOTAGE_FRESH_ROUND_REJECTS_OLD_WRITES', async () => {
      await denied(host, 'repair_browser_sabotage', {round: next.scope, start: expired.start, panel: 0});
      await denied(browsers[next.impostor], 'request_browser_sabotage', {round: round.scope, action: {kind: 'lights'}});
    });
    await step('SABOTAGE_HISTORY_PRESERVES_NATIVE_RESULT', async () => {
      const history = await every(round.lobby, view => view.phase === 'ended' &&
        view.result?.outcome === 'impostors_win' && view.result.meltdown === 'life_support');
      for (const view of history) assert.deepEqual(view.result, expired.result);
      for (const index of participants) assert.ok(agents[index]);
    });
    return next;
  });
  await step('SABOTAGE_REVOKED_IMPOSTOR_SESSION_DENIED', async () => {
    const input = {round: fresh.scope, action: {kind: 'lights'}};
    assert.equal(await native(browsers[fresh.impostor], 'get_browser_lobby_role', fresh.scope.lobby), 1);
    await reconnect(fresh.impostor, 'SABOTAGE_IMPOSTOR', async () => {
      await denied(browsers[fresh.impostor], 'request_browser_sabotage', input);
      const observer = fresh.crew[0];
      assert.equal((await state(observer, fresh.lobby)).browser_sabotage.lights, null);
    });
  });
}
