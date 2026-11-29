import assert from 'node:assert/strict';
import {prepareMovement, walk} from '../alpha-operator/gameplay-checks.mjs';
import {exactView} from '../alpha-operator/repeatable-browser-acceptance.mjs';
import {raw, hash, native, denied, tap} from './mixed-browser-sabotage.mjs';

const names = ['Map Host', 'Map Chrome', 'Map Chrome B', 'Map Firefox'];
const spawn = [[1200,200],[1120,170],[1280,170],[1060,230]];

export async function acceptBrowserKills({agents, browsers, step, until, reconnect, restart, killRestart, mapOnly = false}) {
  let [host] = browsers;
  const state = (index, lobby) => native(browsers[index], 'get_browser_game_state', raw(lobby));
  const own = (index, view) => view.players.find(row => hash(row.key) === agents[index]);
  const all = (round, check, timeout) => until(async () => {
    const views = await Promise.all(round.members.map(index => state(index, round.lobby)));
    return views.every(check) && views;
  }, timeout);
  const event = async (browser, id, kind) => {
    await browser.evaluate(() => { delete window.sabotageFixtureAction; });
    let nextClick = 0;
    return hash(await until(async () => {
      const result = await browser.evaluate(() => window.sabotageFixtureAction);
      if (result) return result;
      if (Date.now() >= nextClick && await tap(browser, id, kind)) nextClick = Date.now() + 4000;
      return null;
    }, 90000));
  };
  const request = (round, action) => native(browsers[round.impostor], 'request_browser_sabotage', {round: round.scope, action});
  const complete = (round, index) => until(async () => {
    if ((await state(index, round.lobby)).my_tasks_done.includes(0)) return true;
    return !!await native(browsers[index], 'complete_browser_console', {lobby: raw(round.lobby), task_id: 0});
  }, 45000);
  const endByTasks = async round => {
    await Promise.all(round.crew.map(index => complete(round, index)));
    return all(round, view => view.phase === 'ended' && view.result?.outcome === 'crew_win', 90000);
  };

  async function startRound(members, previous, label) {
    await host.evaluate(count => { document.getElementById('player-count').value = String(count); }, members.length);
    const lobby = await step(label + '_HOST_LOBBY', () =>
      event(host, previous ? 'new-game' : 'create-lobby', previous ? 'new' : 'create'));
    const code = await until(async () => (await state(0, lobby)).code);
    await step(label + '_GUEST_JOINS', async () => {
      for (const [offset,index] of members.slice(1).entries()) {
        await until(async () => (await state(index, lobby)).players.length >= offset + 1);
        await browsers[index].evaluate(code => {
          const input = document.getElementById('room-code');
          input.value = code;
          input.dispatchEvent(new Event('input', {bubbles: true}));
        }, code);
        await event(browsers[index], 'join-lobby', 'join');
      }
      await all({lobby, members}, view => view.players.length === members.length);
    });
    const commit = await step(label + '_ROLE_COMMIT', () => event(host, 'start-round', 'start'));
    const round = {lobby, commit, members, scope: {lobby: raw(lobby), role_commit: raw(commit)}};
    const roles = await step(label + '_VERIFIED_ROLES', async () => {
      await all(round, view => view.phase === 'playing' && hash(view.browser_sabotage.role_commit) === commit);
      return Promise.all(members.map(index => until(async () => {
        const role = await native(browsers[index], 'get_browser_lobby_role', raw(lobby));
        return [0,1].includes(role) ? {index, role} : null;
      })));
    });
    assert.equal(roles.filter(row => row.role === 1).length, 1);
    return {...round, impostor: roles.find(row => row.role === 1).index,
      crew: roles.filter(row => row.role === 0).map(row => row.index)};
  }

  async function guestRound(members, previous) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const label = `KILL_FIXTURE_${members.length}_SEATS_DEAL_${attempt + 1}`;
      const round = await startRound(members, previous, label);
      if (round.impostor !== 0) return round;
      await step(label + '_HOST_IMPOSTOR_WARMUP_CREW_WIN', () => endByTasks(round));
      previous = round;
    }
    throw Error('No guest impostor received a verified role');
  }

  async function approach(round, index, target) {
    const browser = browsers[index];
    const view = await state(index, round.lobby);
    const [x, y] = spawn[own(target, view).seat];
    await until(() => browser.evaluate(name => {
      const map = document.getElementById('gameplay-map');
      return !map.hidden && window.gameplayObservedPoints?.[name] != null;
    }, names[index]), 45000);
    // Stop just short of the other player, using the real keyboard and map.
    await walk(browser, names[index], until, [[0,x],[1,y+16]], {localOnly:true, timeout:30000});
  }

  async function kill(round, victim) {
    await step('GUEST_IMPOSTOR_WALKS_TO_VICTIM', () => approach(round, round.impostor, victim));
    await step('GUEST_IMPOSTOR_KILL_CONTROL_READY', () =>
      until(() => browsers[round.impostor].evaluate(name => {
        const button = document.getElementById('kill-player');
        return !button.hidden && !button.disabled && button.textContent.includes(name);
      }, names[victim]), 45000));
    if (killRestart) await step('KILL_RESTART_ARMED_IN_INSTALLED_HOST_WORKER', () => host.armKillRestart());
    await step('GUEST_IMPOSTOR_KILL_CONTROL_CLICKED', () =>
      until(() => tap(browsers[round.impostor], 'kill-player'), 12000));
    if (killRestart) {
      const death = await step('KILL_RESTART_NATIVE_COMMIT_BEFORE_RECEIVER_COMPLETION', async () =>
        hash(await until(() => host.killRestartCheckpoint(), 45000)));
      await step('KILL_RESTART_HOST_BROWSER_CRASHED_AND_REOPENED_SAME_IDENTITY', async () => {
        await restart(0, 'KILL_HOST');
        host = browsers[0];
        assert.equal(await host.killRestartCheckpoint(), null);
        await until(async () => hash(await native(host, 'get_selected_browser_lobby')) === round.lobby, 45000);
      });
      await step('KILL_RESTART_ORIGINAL_DEATH_AND_COOLDOWN_CONVERGE', async () => {
        const views = await all(round, view => own(victim, view)?.dead && view.bodies.length === 1 &&
          hash(view.bodies[0].death) === death, 45000);
        assert.ok(views.every(view => Number(view.kill_ready_at) > Number(round.readyAt) &&
          view.players.filter(player => player.dead).length === 1));
        assert.ok(views.every(view => view.kill_ready_at === views[0].kill_ready_at));
      });
    }
    return step('GUEST_KILL_APPEARS_IN_NATIVE_ROUND', () =>
      all(round, view => own(victim, view)?.dead, 45000));
  }

  await step('KILLS_GENUINE_CHROMIUM_AND_FIREFOX_PROFILES', async () => {
    await Promise.all(browsers.map(browser => browser.navigate('/browser-demo.html')));
    await Promise.all(browsers.map(browser => until(() => browser.evaluate(() =>
      document.getElementById('connection-state').dataset.status === 'ready'))));
    await Promise.all(browsers.map((browser, index) => prepareMovement(browser, names[index])));
  });

  if (mapOnly) {
    await host.evaluate(() => { document.getElementById('task-count').value = '6'; });
    const round = await startRound([0, 1, 3], null, 'MEDBAY');
    const crew = round.crew.find(index => index !== 0);
    const scanner = browsers[crew];
    const snapshot = await state(crew, round.lobby);
    const seat = own(crew, snapshot).seat;
    const medbay = {round: round.scope, consent: true};
    const impostor = browsers[round.impostor];
    await step('MAINTENANCE_ROLE_AND_REMOTE_VISIBILITY', async () => {
      const route = [[0, 1000], [1, 245]];
      const options = {localOnly: true, timeout: 25000};
      await Promise.all([
        walk(impostor, names[round.impostor], until, route, options),
        walk(scanner, names[crew], until, route, options),
      ]);
      const visibleToCrew = () => scanner.evaluate(name =>
        Object.hasOwn(window.gameplayObservedPoints, name), names[round.impostor]);
      await until(visibleToCrew);
      assert.equal(await scanner.evaluate(() => document.getElementById('use-vent').hidden), true);
      await until(() => tap(impostor, 'use-vent'));
      await until(async () => !await visibleToCrew());
      await until(() => impostor.evaluate(() => {
        const link = document.querySelector('#vent-links [data-vent="1"]');
        if (!link) return false;
        link.click();
        return true;
      }));
      await until(() => impostor.evaluate(() => {
        const link = document.querySelector('#vent-links [data-vent="0"]');
        if (!link) return false;
        link.click();
        return true;
      }));
      await until(() => tap(impostor, 'use-vent'));
      await until(visibleToCrew);
      await until(() => tap(impostor, 'use-vent'));
      await until(async () => !await visibleToCrew());
    });
    await step('MEDBAY_REJECTS_WRONG_ROLE_SCOPE_AND_CALLER_PROOF', async () => {
      await all(round, view => view.role_reveals.length === 0);
      await denied(scanner, 'request_browser_medbay', {...medbay, consent: false});
      await denied(scanner, 'request_browser_medbay', {...medbay, seat: own(round.impostor, snapshot).seat});
      await denied(scanner, 'request_browser_medbay', {...medbay, round: {...round.scope, role_commit: round.scope.lobby}});
      await denied(scanner, 'scan_browser_medbay', {round: round.scope, seat,
        proof: {role_salt: Array(16).fill(0), path: Array.from({length: 6}, () => Array(32).fill(0))}});
      await denied(browsers[round.impostor], 'request_browser_medbay', medbay);
      await denied(scanner, 'complete_browser_console', {lobby: round.scope.lobby, task_id: 5});
    });
    await step('ARRIVE_AT_ASSIGNED_MEDBAY_CONSOLE', async () => {
      await walk(scanner, names[crew], until, [
        [0, 1200], [1, 450], [0, 470], [1, 890], [0, 400],
      ], {localOnly: true, timeout: 25000});
      await until(() => scanner.evaluate(() => {
        const use = document.getElementById('use-console');
        return !use.disabled && use.textContent.includes('Medical Scan');
      }), 15000);
    });
    await step('MEDBAY_SCAN_REQUIRES_PLAYER_CONFIRMATION', async () => {
      await until(() => tap(scanner, 'use-console'));
      await until(() => scanner.evaluate(() => {
        const scan = document.querySelector('[data-mg="scan"]');
        return scan && !scan.disabled && scan.textContent === 'Confirm public scan';
      }), 10000);
      await scanner.evaluate(() => document.querySelector('[data-mg="scan"]').click());
      assert.equal(await scanner.evaluate(() => document.getElementById('console-game').open), true);
      await all(round, view => view.role_reveals.length === 0);
      await scanner.evaluate(() => document.querySelector('[data-mg="scan"]').focus());
      await scanner.holdKey('Enter', 45);
    });
    await step('MEDBAY_OPENING_INDEPENDENTLY_PROJECTS_IN_BOTH_BROWSERS', async () => {
      await all(round, view => view.role_reveals.length === 1 &&
        view.role_reveals[0][0] === seat && view.role_reveals[0][1] === 0);
      assert.ok((await state(crew, round.lobby)).my_tasks_done.includes(5));
      await scanner.navigate('/browser-demo.html');
      await until(() => scanner.evaluate(() => document.getElementById('seat-list').textContent.includes('Verified crew')));
      assert.deepEqual((await state(crew, round.lobby)).role_reveals, [[seat, 0]]);
      await prepareMovement(scanner, names[crew]);
    });
    await step('NATIVE_MEETING_CLEARS_MAINTENANCE', async () => {
      await walk(scanner, names[crew], until, [
        [0, 1200], [1, 465], [0, 1240], [1, 885], [0, 1200],
      ], {localOnly: true, timeout: 25000});
      await until(() => tap(scanner, 'call-emergency'));
      await all(round, view => view.phase === 'meeting');
      await until(() => impostor.evaluate(() => document.getElementById('gameplay-map').hidden));
      await Promise.all(round.members.map(index => until(() => tap(browsers[index], 'vote-skip'), 45000)));
      await all(round, view => view.phase === 'playing' && view.active_meeting?.resolved);
      await until(async () => await tap(impostor, 'meeting-back') ||
        impostor.evaluate(() => !document.getElementById('gameplay-map').hidden));
      await until(() => impostor.evaluate(() => {
        const button = document.getElementById('use-vent');
        return !button.hidden && button.textContent.startsWith('Enter') &&
          document.querySelector('#vent-links').childElementCount === 0;
      }));
    });
    return;
  }

  const three = await step('THREE_PLAYERS_GUEST_IMPOSTOR_ROLE_VERIFIED', () => guestRound([0,1,3]));
  await step('KILL_WRONG_ROLE_SCOPE_AND_RAW_EXTERNS_DENIED', async () => {
    const previous = await state(0, three.lobby);
    const player = three.crew.find(index => index !== 0);
    const payload = {round: three.scope, action: {victim_seat: own(player, previous).seat, x: 1200, y: 200}};
    await denied(host, 'request_browser_kill', payload);
    await denied(host, 'apply_browser_kill', payload);
    await denied(host, 'start_local_browser_kill', payload);
    await denied(browsers[three.impostor], 'request_browser_kill',
      {...payload, round: {...three.scope, role_commit: three.scope.lobby}});
  });
  const victim3 = three.crew.find(index => index !== 0);
  three.readyAt = (await state(three.impostor, three.lobby)).kill_ready_at;
  await kill(three, victim3);
  const finishAttempts = killRestart ? await step('CONCURRENT_HOST_RESULT_ATTEMPTS', () =>
    Promise.allSettled(Array.from({length: 3}, () =>
      native(host, 'finish_browser_round', three.scope.lobby)))) : [];
  const [beforeRestart] = await step('THREE_PLAYERS_GUEST_UI_KILL_NATIVE_PARITY', async () => {
    const views = await all(three, view => view.phase === 'ended' &&
      view.result?.outcome === 'impostors_win' && view.result.impostors_alive === 1 && view.result.crew_alive === 1);
    for (const view of views) {
      assert.deepEqual(view.result, views[0].result);
      assert.equal(view.bodies.length, 1);
      assert.equal(hash(view.bodies[0].key), agents[victim3]);
      assert.equal(Object.values(view.bodies[0].death).length, 39);
      assert.equal(hash(view.bodies[0].death), hash(views[0].bodies[0].death));
    }
    for (const attempt of finishAttempts) {
      if (attempt.status === 'fulfilled' && attempt.value) assert.deepEqual(attempt.value, views[0].result);
    }
    if (killRestart) assert.deepEqual(await native(host, 'finish_browser_round', three.scope.lobby), views[0].result);
    await denied(browsers[three.impostor], 'request_browser_kill', {round: three.scope,
      action: {victim_seat: own(0, views[0]).seat, x: 1200, y: 200}});
    return views;
  });
  if (killRestart) return;

  await step('KILL_HOST_EXTENSION_PROCESS_RESTARTED', async () => {
    // Keep the host's installed Lair identity and DNA in the persistent profile.
    await restart(0, 'KILL_HOST');
    host = browsers[0];
    await until(() => host.evaluate(code =>
      document.getElementById('active-code').textContent === code &&
      document.getElementById('round-state').textContent === 'Phase: Ended · Impostors win',
    beforeRestart.code));
    await prepareMovement(host, names[0]);
  });

  const assertCommittedDeath = async () => {
    const afterRestart = await state(0, three.lobby);
    assert.equal(afterRestart.phase, 'ended');
    assert.ok(own(victim3, afterRestart).dead);
    assert.deepEqual(afterRestart.result, beforeRestart.result);
    assert.deepEqual(afterRestart.bodies, beforeRestart.bodies);
    assert.deepEqual(afterRestart.role_reveals, beforeRestart.role_reveals);
  };
  await step('KILL_HOST_EXTENSION_RESTART_PRESERVES_NATIVE_DEATH_AND_RESULT', async () => {
    assert.equal(hash(await native(host, 'get_selected_browser_lobby')), three.lobby);
    // Finished rounds omit the live sabotage projection. Verify the
    // commitment using the public native authority's exact historical view.
    const view = await exactView(host, three.lobby, three.commit);
    assert.equal(view.phase, 'ended');
    assert.equal(hash(view.lobby_action), three.lobby);
    assert.equal(hash(view.role_commit_action), three.commit);
    assert.ok(view.seats.find(seat => hash(seat.agent) === agents[victim3])?.dead);
    await assertCommittedDeath();
  });

  await step('KILL_HOST_RESTART_REJECTS_A_NEW_REQUEST_FOR_THE_SAME_VICTIM', async () => {
    // A fresh signed-frame retry after a lost response is covered in receiver
    // tests. The ended round must reject a new request for the same target.
    const originalBody = beforeRestart.bodies[0];
    await denied(browsers[three.impostor], 'request_browser_kill', {round: three.scope,
      action: {victim_seat: own(victim3, beforeRestart).seat, x: originalBody.at.x, y: originalBody.at.y}});
    await assertCommittedDeath();
  });

  const four = await step('FOUR_PLAYERS_FRESH_COMMIT_AND_NO_OLD_DEATHS', async () => {
    const round = await guestRound([0,1,2,3], three);
    assert.notEqual(round.lobby, three.lobby);
    assert.notEqual(round.commit, three.commit);
    await all(round, view => view.bodies.length === 0 && view.players.every(player => !player.dead));
    await denied(browsers[round.impostor], 'request_browser_kill',
      {round: three.scope, action: {victim_seat: 0, x: 1200, y: 200}});
    return round;
  });
  await step('OLD_NATIVE_DEATH_AND_RESULT_RECOVERED_AFTER_FRESH_SELECTION', async () => {
    await Promise.all(three.members.map(index => until(async () =>
      hash(await native(browsers[index], 'get_selected_browser_lobby')) === four.lobby)));
    const history = await all(three, view => view.phase === 'ended' && own(victim3, view)?.dead);
    for (const view of history) {
      assert.deepEqual(view.result, beforeRestart.result);
      assert.deepEqual(view.bodies, beforeRestart.bodies);
      assert.deepEqual(view.role_reveals, beforeRestart.role_reveals);
    }
    const exact = await until(async () => {
      const view = await exactView(host, three.lobby, three.commit);
      return view.phase === 'ended' && view;
    });
    assert.equal(hash(exact.role_commit_action), three.commit);
    assert.ok(exact.seats.find(seat => hash(seat.agent) === agents[victim3])?.dead);
  });

  const victim = four.crew.find(index => index !== 0);
  await step('FOUR_PLAYERS_GUEST_APPROACHES_CREWMATE', () => approach(four, four.impostor, victim));
  const crisis = await step('FOUR_PLAYERS_CRISIS_ACTIVE_BEFORE_KILL', async () => {
    await request(four, {kind:'crisis', crisis:'nav_drift'});
    const [view] = await all(four, view => view.browser_sabotage.crisis?.kind === 'nav_drift', 25000);
    return view.browser_sabotage.crisis;
  });
  const body = await step('FOUR_PLAYERS_NATIVE_DEATH_DURING_CRISIS', async () => {
    await until(() => browsers[four.impostor].evaluate(name => {
      const button = document.getElementById('kill-player');
      return !button.hidden && !button.disabled && button.textContent.includes(name);
    }, names[victim]), 15000);
    assert.ok(await tap(browsers[four.impostor], 'kill-player'));
    const [view] = await all(four, item => own(victim, item)?.dead, 25000);
    assert.equal(view.phase, 'playing');
    assert.equal(view.browser_sabotage.crisis?.kind, 'nav_drift');
    assert.equal(view.bodies.length, 1);
    assert.equal(hash(view.bodies[0].key), agents[victim]);
    return view.bodies[0];
  });

  await step('GHOST_TRAVERSES_WALL_AND_CAN_COMPLETE_CREW_TASK', async () => {
    const browser = browsers[victim];
    await walk(browser, names[victim], until, [[1,45]], {localOnly:true, timeout:30000});
    await complete(four, victim);
    await all(four, view => view.tasks_done === 1);
    await denied(browser, 'press_browser_emergency', four.scope.lobby);
    await denied(browser, 'repair_browser_sabotage', {round:four.scope, start:crisis.start, panel:0});
    await denied(browser, 'report_browser_body',
      {...four.scope, death: body.death});
  });
  await step('LIVE_REPORT_CANCELS_CRISIS_AND_ALL_SEE_ONE_MEETING', async () => {
    assert.equal((await state(0, four.lobby)).browser_sabotage.crisis?.kind, 'nav_drift');
    await denied(host, 'press_browser_emergency', four.scope.lobby);
    const reporter = four.crew.find(index => index !== victim && index !== 0);
    await approach(four, reporter, victim);
    await until(() => tap(browsers[reporter], 'report-body'));
    const competingReport = native(browsers[four.impostor], 'report_browser_body',
      {...four.scope, death: body.death});
    // Either observer may submit first while the host is still advancing the round.
    // A request which reaches the coordinator after consumption can be denied.
    await Promise.allSettled([competingReport]);
    const views = await all(four, view => view.phase === 'meeting' && view.bodies.length === 0 &&
      view.active_meeting?.trigger === 'body_report' && view.browser_sabotage.crisis === null);
    const meeting = hash(views[0].active_meeting.meeting);
    assert.ok(views.every(view => hash(view.active_meeting.meeting) === meeting));
    await denied(browsers[four.impostor], 'request_browser_kill', {round: four.scope,
      action: {victim_seat: own(0, views[0]).seat, x: 1200, y: 200}});
    await denied(host, 'report_browser_body', {...four.scope, death: body.death});
    await denied(browsers[victim], 'browser_commit_vote', {lobby:four.scope.lobby,
      ballot:{meeting:raw(meeting),commitment:Array(32).fill(0)}});
  });
  await step('LIVING_PLAYERS_EJECT_IMPOSTOR_AND_ALL_SEE_CREW_WIN', async () => {
    const view = await state(0, four.lobby);
    const target = own(four.impostor, view).seat;
    await Promise.all(four.members.filter(index => index !== victim).map(index =>
      until(() => tap(browsers[index], 'vote-seat-' + target), 45000)));
    const views = await all(four, item => item.phase === 'ended' && item.result?.outcome === 'crew_win' &&
      item.result.impostors_alive === 0 && own(four.impostor,item).dead, 75000);
    for (const item of views) assert.deepEqual(item.result, views[0].result);
  });
  await step('REVOKED_KILL_IMPOSTOR_DENIED_IN_FRESH_LIVE_ROUND', async () => {
    const fresh = await guestRound([0,1,3], four);
    const view = await state(0, fresh.lobby);
    const payload = {round:fresh.scope, action:{victim_seat:own(0, view).seat, x:1200, y:200}};
    await reconnect(fresh.impostor, 'KILL_IMPOSTOR', async () => {
      await denied(browsers[fresh.impostor], 'request_browser_kill', payload);
      assert.ok((await state(0, fresh.lobby)).players.every(player => !player.dead));
    });
  });
}
