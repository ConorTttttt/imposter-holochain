import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {names, prepareMovement, walk} from '../alpha-operator/gameplay-checks.mjs';

const participants = [0, 1, 3];
export const raw = value => Array.from(Buffer.from(value.slice(1), 'base64url'));
export const hash = value => 'u' + Buffer.from(Object.values(value)).toString('base64url');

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
      const receive = event => {
        if (event.detail.kind !== kind) return;
        window.removeEventListener('imposter:action', receive);
        window.sabotageFixtureAction = Object.values(kind === 'start' ? event.detail.record.role_commit :
          event.detail.record.signed_action.hashed.hash);
      };
      window.addEventListener('imposter:action', receive);
    }
    button.click();
    return true;
  }, {id, kind});
}

export async function acceptBrowserSabotage({agents, browsers, step, until, reconnect}) {
  const [host] = browsers;
  const state = (index, lobby) => native(browsers[index], 'get_browser_game_state', raw(lobby));
  const every = (lobby, check, timeout) => until(async () => {
    const states = await Promise.all(participants.map(index => state(index, lobby)));
    return states.every(check) && states;
  }, timeout);
  const event = async (browser, id, kind) => {
    await until(() => tap(browser, id, kind));
    return hash(await until(() => browser.evaluate(() => window.sabotageFixtureAction)));
  };

  async function startRound(previous, diagnose = false) {
    const diagnostic = (name, check) => diagnose ? step('HISTORY_DIAGNOSTIC_' + name, check) : check();
    const lobby = await diagnostic('HOST_UI_NEW_LOBBY', () =>
      event(host, previous ? 'new-game' : 'create-lobby', previous ? 'new' : 'create'));
    const code = await diagnostic('HOST_NATIVE_LOBBY_READABLE', () => until(async () => (await state(0, lobby)).code));
    for (const [offset, index] of participants.slice(1).entries()) {
      const browser = browsers[index];
      const guest = index === 3 ? 'FIREFOX' : 'CHROMIUM';
      await diagnostic(guest + '_NATIVE_ROSTER_VISIBLE', () =>
        until(async () => (await state(index, lobby)).players.length === offset + 1));
      await browser.evaluate(code => {
        const input = document.getElementById('room-code');
        input.value = code;
        input.dispatchEvent(new Event('input', {bubbles: true}));
      }, code);
      await diagnostic(guest + '_JOIN_UI', async () => {
        try {
          await event(browser, 'join-lobby', 'join');
        } catch (error) {
          if (diagnose) {
            const cause = await browser.evaluate(() => {
              const notice = document.getElementById('notice');
              if (notice?.dataset.error !== 'true') return 'NO_UI_ERROR';
              const text = notice.textContent;
              if (/Lobby not found yet/i.test(text)) return 'LOBBY_CODE_NOT_FOUND';
              if (/indexed action is not native Valid/i.test(text)) return 'INDEXED_ACTION_UNAVAILABLE';
              return 'OTHER_UI_ERROR';
            }).catch(() => 'BROWSER_UNREACHABLE');
            console.log(`HISTORY_DIAGNOSTIC_${guest}_${cause}`);
          }
          throw error;
        }
      });
    }
    await diagnostic('ALL_SEATS_VISIBLE', () => every(lobby, snapshot => snapshot.players.length === participants.length));
    const commit = await diagnostic('HOST_UI_ROLE_COMMIT', () => event(host, 'start-round', 'start'));
    await diagnostic('NATIVE_ROLE_COMMIT_VISIBLE', () => every(lobby, snapshot => snapshot.phase === 'playing' &&
      !snapshot.result && hash(snapshot.browser_sabotage.lobby) === lobby && hash(snapshot.browser_sabotage.role_commit) === commit));
    const roles = await diagnostic('OWN_ROLE_RECOVERY', () => Promise.all(participants.map(index => until(async () => {
      const role = await native(browsers[index], 'get_browser_lobby_role', raw(lobby));
      return role === 0 || role === 1 ? {index, role} : null;
    }))));
    assert.equal(roles.filter(row => row.role === 1).length, 1);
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
  function repair(round, index, start, panel) {
    return native(browsers[index], 'repair_browser_sabotage', {round: round.scope, start, panel});
  }
  function doorPoint(browser, name) {
    return browser.evaluate(name => (window.gameplayObservedPoints[name]?.[1] ?? -1000) + 27.5, name);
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
      const current = await startRound(previous);
      if (current.impostor !== 0) return current;
      // Role assignment is genuine. End any host-impostor warm-up using ordinary tasks.
      await Promise.all(current.crew.map(index => native(browsers[index], 'complete_browser_console',
        {lobby: current.scope.lobby, task_id: 0})));
      await every(current.lobby, snapshot => snapshot.result?.outcome === 'crew_win');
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
  await step('SABOTAGE_LIGHTS_REPAIR_AND_DUPLICATE_DENIAL', async () => {
    await denied(browsers[2], 'repair_browser_sabotage', {round: round.scope, start, panel: 0});
    await denied(host, 'repair_browser_sabotage', {round: round.scope, start, panel: 1});
    await repair(round, 3, start, 0);
    await every(round.lobby, view => !view.browser_sabotage.lights, 30000);
    await denied(host, 'repair_browser_sabotage', {round: round.scope, start, panel: 0});
  });
  const commsWalker = round.crew.find(index => index !== 0);
  await step('SABOTAGE_COMMUNICATIONS_CONSOLE_REACHABLE', async () => {
    const name = names[participants.indexOf(commsWalker)];
    await walk(browsers[commsWalker], name, until, [[0, 1200], [1, 455], [0, 1420], [1, 425]]);
  });
  await step('SABOTAGE_COMMUNICATIONS_UI_AND_STATE', async () => {
    await uiRequest(round, 'Disrupt communications');
    await every(round.lobby, view => Boolean(view.browser_sabotage.comms), 30000);
    for (const index of participants) await until(() => browsers[index].evaluate(() =>
      document.getElementById('task-progress').hidden && !document.getElementById('console-tasks').children.length), 15000);
  });
  await step('SABOTAGE_COMMUNICATIONS_KEYBOARD_REPAIR', async () => {
    await until(() => browsers[commsWalker].evaluate(() => !document.getElementById('use-repair').hidden), 15000);
    await browsers[commsWalker].holdKey('e', 3200);
    await every(round.lobby, view => !view.browser_sabotage.comms, 30000);
    for (const index of participants) await until(() => browsers[index].evaluate(() => !document.getElementById('task-progress').hidden), 15000);
  });

  await step('SABOTAGE_LOCKDOWN_COLLISION_AND_REOPEN', async () => {
    await walk(host, names[0], until, [[0, 1200], [1, 273]]);
    await uiRequest(round, 'Lock room', 0);
    await every(round.lobby, view => view.browser_sabotage.doors.some(door => door.room === 0), 8000);
    await host.holdKey('s', 450);
    assert.ok(await doorPoint(host, names[0]) < 300);
    await every(round.lobby, view => !view.browser_sabotage.doors.length, 15000);
    await host.holdKey('s', 450);
    assert.ok(await doorPoint(host, names[0]) > 312);
  });

  async function activeCrisis(kind) {
    await request(round, {kind: 'crisis', crisis: kind});
    const [view] = await every(round.lobby, item => item.browser_sabotage.crisis?.kind === kind, 35000);
    return view.browser_sabotage.crisis;
  }
  async function readyForCrisis() {
    await every(round.lobby, ({browser_sabotage: s}) => !s.crisis && s.crisis_ready_at_ms <= s.sampled_at_ms, 45000);
  }

  await step('SABOTAGE_REACTOR_TWO_INDEPENDENT_PLAYERS', async () => {
    const {start} = await activeCrisis('reactor');
    await denied(host, 'press_browser_emergency', round.scope.lobby);
    await request(round, {kind: 'crisis', crisis: 'nav_drift'}).catch(() => {});
    assert.equal((await state(0, round.lobby)).browser_sabotage.crisis.kind, 'reactor');
    assert.ok((await state(0, round.lobby)).browser_sabotage.expired_crisis == null);
    const press = async (index, panel) => {
      for (let attempt = 0; attempt < 9; attempt++) {
        if (!(await state(index, round.lobby)).browser_sabotage.crisis) return;
        await repair(round, index, start, panel).catch(() => {});
        await delay(900);
      }
    };
    await Promise.all([press(round.crew[0], 0), press(round.crew[1], 1)]);
    await every(round.lobby, item => !item.browser_sabotage.crisis && !item.browser_sabotage.expired_crisis);
  });

  for (const [kind, count] of [['life_support', 2], ['nav_drift', 3]]) {
    await step(`SABOTAGE_${kind.toUpperCase()}_ALL_TERMINALS`, async () => {
      await readyForCrisis();
      const {start} = await activeCrisis(kind);
      await repair(round, round.crew[0], start, 0);
      await every(round.lobby, item => item.browser_sabotage.crisis?.panels[0]);
      await denied(host, 'repair_browser_sabotage', {round: round.scope, start, panel: 0});
      for (let panel = 1; panel < count; panel++) {
        await repair(round, round.crew[panel % 2], start, panel);
      }
      await every(round.lobby, item => !item.browser_sabotage.crisis && !item.browser_sabotage.expired_crisis);
    });
  }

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
    const next = await startRound(round, true);
    assert.notEqual(next.lobby, round.lobby);
    assert.notEqual(next.commit, round.commit);
    await step('HISTORY_DIAGNOSTIC_FRESH_SABOTAGE_EMPTY', () => every(next.lobby, ({browser_sabotage: s}) =>
      s.lights == null && s.comms == null &&
      s.doors.length === 0 && s.crisis == null && s.expired_crisis == null && s.crisis_ready_at_ms === 0 &&
      s.doors_ready_at_ms === 0 && s.lights_ready_at_ms === 0 && s.comms_ready_at_ms === 0));
    await denied(host, 'repair_browser_sabotage', {round: next.scope, start: expired.start, panel: 0});
    await denied(browsers[next.impostor], 'request_browser_sabotage', {round: round.scope, action: {kind: 'lights'}});
    await step('HISTORY_DIAGNOSTIC_OLD_RESULT_EXACT', async () =>
      assert.deepEqual((await state(0, round.lobby)).result, expired.result));
    for (const index of participants) assert.ok(agents[index]);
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
