import assert from 'node:assert/strict';
import {prepareMovement, walk} from '../alpha-operator/gameplay-checks.mjs';
import {raw, hash, native, denied, tap, fixtureAction} from './mixed-browser-sabotage.mjs';

const names = ['Map Host', 'Map Chrome', 'Map Chrome B', 'Map Firefox'];
const spawn = [[1200,200],[1120,170],[1280,170],[1060,230]];

export async function acceptBrowserKills({agents, browsers, step, until, reconnect, restart, killRestart}) {
  let [host] = browsers;
  const state = (index, lobby) => native(browsers[index], 'get_browser_game_state', raw(lobby));
  const own = (index, view) => view.players.find(row => hash(row.key) === agents[index]);
  const all = (round, check, timeout) => until(async () => {
    const views = await Promise.all(round.members.map(index => state(index, round.lobby)));
    return views.every(check) && views;
  }, timeout);
  const event = (browser, id, kind) => fixtureAction(browser, until, id, kind);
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

  async function kill(round, victim, interrupt = false) {
    await step('GUEST_IMPOSTOR_WALKS_TO_VICTIM', () => approach(round, round.impostor, victim));
    await step('GUEST_IMPOSTOR_KILL_CONTROL_READY', () =>
      until(() => browsers[round.impostor].evaluate(name => {
        const button = document.getElementById('kill-player');
        return !button.hidden && !button.disabled && button.textContent.includes(name);
      }, names[victim]), 45000));
    if (interrupt) await step('KILL_RESTART_ARMED_IN_INSTALLED_HOST_WORKER', () => host.armKillRestart());
    await step('GUEST_IMPOSTOR_KILL_CONTROL_CLICKED', () =>
      until(() => tap(browsers[round.impostor], 'kill-player'), 12000));
    if (interrupt) {
      const death = await step('KILL_RESTART_NATIVE_COMMIT_BEFORE_RECEIVER_COMPLETION', async () =>
        hash(await until(() => host.killRestartCheckpoint(), 25000)));
      await step('KILL_RESTART_HOST_BROWSER_REOPENED_SAME_IDENTITY', async () => {
        await restart(0, 'KILL_HOST');
        host = browsers[0];
        assert.equal(await host.killRestartCheckpoint(), null);
        await until(async () => hash(await native(host, 'get_selected_browser_lobby')) === round.lobby, 45000);
      });
      await step('KILL_RESTART_ORIGINAL_DEATH_AND_COOLDOWN_CONVERGE', async () => {
        const views = await all(round, view => own(victim, view)?.dead && view.bodies.length === 1 &&
          hash(view.bodies[0].death) === death, 45000);
        const impostorView = views[round.members.indexOf(round.impostor)];
        assert.ok(Number(impostorView.kill_ready_at) > Number(round.readyAt));
        assert.ok(views.every(view => view.players.filter(player => player.dead).length === 1));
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
  const prior = await step('THREE_PLAYERS_GUEST_UI_KILL_NATIVE_PARITY', async () => {
    const victim = three.crew.find(index => index !== 0);
    three.readyAt = (await state(three.impostor, three.lobby)).kill_ready_at;
    await kill(three, victim, killRestart);
    const finishAttempts = await Promise.allSettled(Array.from({length: 3}, () =>
      native(host, 'finish_browser_round', three.scope.lobby)));
    const views = await all(three, view => view.phase === 'ended' &&
      view.result?.outcome === 'impostors_win' && view.result.impostors_alive === 1 && view.result.crew_alive === 1);
    for (const view of views) assert.deepEqual(view.result, views[0].result);
    for (const attempt of finishAttempts) {
      if (attempt.status === 'fulfilled' && attempt.value) assert.deepEqual(attempt.value, views[0].result);
    }
    await denied(browsers[three.impostor], 'request_browser_kill', {round: three.scope,
      action: {victim_seat: own(0, views[0]).seat, x: 1200, y: 200}});
    assert.equal(views[0].bodies.length, 1);
    return {victim, death: hash(views[0].bodies[0].death), result: views[0].result};
  });
  if (killRestart) return;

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
    const history = await all(three, view => view.phase === 'ended' && own(prior.victim, view)?.dead &&
      view.bodies.length === 1 && hash(view.bodies[0].death) === prior.death);
    for (const view of history) assert.deepEqual(view.result, prior.result);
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
    const views = await all(four, view => view.phase === 'meeting' && view.bodies.length === 0 &&
      view.active_meeting?.trigger === 'body_report' && view.browser_sabotage.crisis === null);
    const meeting = hash(views[0].active_meeting.meeting);
    assert.ok(views.every(view => hash(view.active_meeting.meeting) === meeting));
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
