import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

async function stats(browser) {
  return browser.evaluate(() => new Promise(resolve => {
    const timeout = setTimeout(() => resolve(null), 3000);
    window.dispatchEvent(new CustomEvent('imposter:voice-diagnostics', {detail: result => {
      clearTimeout(timeout);
      resolve(result);
    }}));
  }));
}

async function button(browser, id) {
  await browser.click('#' + id);
}

async function enabled(browser, until, useMic = true) {
  await until(() => browser.evaluate(() => {
    const panel = document.getElementById('browser-voice');
    return panel && !panel.hidden;
  }));
  if (!await stats(browser)) await button(browser, 'voice-enable');
  await until(async () => (await stats(browser))?.signalling);
  if (useMic && !(await stats(browser)).mic) {
    await button(browser, 'voice-microphone');
    await until(async () => (await stats(browser))?.mic);
  }
}

async function allAudio(browsers, until) {
  const expected = browsers.length - 1;
  return Promise.all(browsers.map(browser => until(async () => {
    const view = await stats(browser);
    if (!view?.signalling || !view.audioRunning || view.peers.length !== expected ||
        !view.peers.every(peer => peer.sent > 20 && peer.received > 20)) return null;
    return view.peers.some(peer => peer.rms > 0.004) && view;
  }, 40000)));
}

function elapsed(start) { return Math.round(performance.now() - start); }

export function browserVoiceAcceptance({browsers, step, until, interruptRelay, restart, reconnect, report, forceRelay = false}) {
  const chromium = 0, firefox = 3;

  async function measure(players) {
    let first;
    try {
      first = await allAudio(players, until);
    } catch (error) {
      // This view contains enumerated states, counts and signal levels only.
      report.initialMediaDiagnostics = await Promise.all(players.map(browser => stats(browser).catch(() => null)));
      throw error;
    }
    const start = performance.now();
    await delay(2000);
    const second = await allAudio(players, until);
    const ms = elapsed(start);
    const metrics = second.map((view, index) => {
      const sum = (peers, key) => peers.reduce((total, peer) => total + peer[key], 0);
      assert(sum(view.peers, 'sent') > sum(first[index].peers, 'sent'));
      assert(sum(view.peers, 'received') > sum(first[index].peers, 'received'));
      return {
        peerConnections: view.peers.length,
        establishmentMs: view.peers.map(peer => peer.establishmentMs).filter(Number.isFinite),
        packetsSent: sum(view.peers, 'sent'),
        packetsReceived: sum(view.peers, 'received'),
        uploadBitsPerSecond: Math.round((sum(view.peers, 'bytesSent') - sum(first[index].peers, 'bytesSent')) * 8000 / ms),
        downloadBitsPerSecond: Math.round((sum(view.peers, 'bytesReceived') - sum(first[index].peers, 'bytesReceived')) * 8000 / ms),
        receivedRms: Number(Math.max(...view.peers.map(peer => peer.rms)).toFixed(5)),
        candidateTypes: view.peers.map(peer => [peer.localCandidate, peer.remoteCandidate]),
      };
    });
    return {sampleMs: ms, browsers: metrics};
  }

  return {
    async lobby(prefix, indexes) {
      const players = indexes.map(index => browsers[index]);
      if (prefix === 'GAME_2') await step('VOICE_NEW_LOBBY_EXCLUDES_REPLACED_GUEST', async () => {
        const replaced = browsers[2];
        await until(async () => (await stats(replaced))?.peers.length === 0);
        assert.equal(await stats(browsers[chromium]), null);
      });
      await step(prefix + '_VOICE_INSTALLED_MIXED_BROWSER_MEDIA', async () => {
        await Promise.all(players.map(browser => enabled(browser, until, false)));
        await Promise.all(players.map(async browser => assert.equal((await stats(browser)).mic, false)));
        await Promise.all(players.map(browser => enabled(browser, until)));
        report[prefix] = await measure(players);
        if (prefix === 'FOUR_PLAYER' || forceRelay) {
          assert(report[prefix].browsers.every(browser => browser.candidateTypes.every(([local, remote]) =>
            local === 'relay' && remote === 'relay')));
        } else {
          assert(report[prefix].browsers.every(browser => browser.candidateTypes.every(([local, remote]) =>
            local && remote && local !== 'relay' && remote !== 'relay')));
        }
      });
      if (prefix !== 'GAME_1') return;
      await step('VOICE_MUTE_DEAFEN_AND_PUSH_TO_TALK', async () => {
        const host = browsers[chromium], guest = browsers[firefox];
        for (const browser of players.slice(1)) await button(browser, 'voice-microphone');
        await until(async () => (await stats(guest)).peers.some(peer => peer.rms > 0.004));
        await button(guest, 'voice-deafen');
        await until(async () => {
          const view = await stats(guest);
          return view.deafened && view.effectiveVolume === 0 && view.peers.every(peer => peer.rms < 0.001);
        });
        await button(guest, 'voice-deafen');
        await until(async () => (await stats(guest)).peers.some(peer => peer.rms > 0.004));
        await button(host, 'voice-mute');
        await until(async () => (await stats(guest)).peers.every(peer => peer.rms < 0.001));
        assert((await stats(host)).muted);
        await button(host, 'voice-mute');
        await button(host, 'voice-ptt');
        await host.evaluate(() => document.getElementById('voice-hold').focus());
        await until(async () => (await stats(guest)).peers.every(peer => peer.rms < 0.001));
        await Promise.all([host.holdKey('v', 4000),
          until(async () => (await stats(guest)).peers.some(peer => peer.rms > 0.004), 5000)]);
        await until(async () => (await stats(guest)).peers.every(peer => peer.rms < 0.001));
        await button(host, 'voice-ptt');
        await button(host, 'voice-microphone');
        await enabled(guest, until);
        await until(async () => (await stats(host)).peers.some(peer => peer.rms > 0.004));
        await Promise.all(players.map(browser => enabled(browser, until)));
      });
      await step('VOICE_RECOVERS_AFTER_ACTUAL_RELAY_PROCESS_RESTART', async () => {
        const start = performance.now();
        await interruptRelay(() => Promise.all(players.map(browser => until(async () => {
          const voice = await stats(browser);
          return voice && !voice.signalling && voice.peers.length === 0;
        }))));
        await allAudio(players, until);
        report.relayRecoveryMs = elapsed(start);
      });
      await step('VOICE_REFRESH_REQUIRES_FRESH_CONSENT_AND_RECOVERS_MEDIA', async () => {
        const start = performance.now();
        await browsers[firefox].navigate('/browser-demo.html');
        await until(() => browsers[firefox].evaluate(() => !document.getElementById('browser-voice')?.hidden));
        assert.equal(await stats(browsers[firefox]), null);
        await enabled(browsers[firefox], until);
        await allAudio(players, until);
        report.refreshRecoveryMs = elapsed(start);
      });
      for (const [index, label] of [[chromium, 'CHROMIUM_HOST'], [firefox, 'FIREFOX_GUEST']]) {
        await step('VOICE_' + label + '_PROCESS_RESTART', async () => {
          const start = performance.now();
          await restart(index, label);
          await enabled(browsers[index], until);
          await allAudio(indexes.map(index => browsers[index]), until);
          report[label + '_restartMs'] = elapsed(start);
        });
      }
      await step('VOICE_GATEWAY_REVOCATION_CLOSES_MEDIA_AND_REAUTHORIZES', async () => {
        const start = performance.now();
        await reconnect(firefox, 'FIREFOX_GUEST', () => until(async () => {
          const host = await stats(browsers[chromium]);
          return host?.peers.length === indexes.length - 2;
        }));
        await enabled(browsers[firefox], until);
        await allAudio(indexes.map(index => browsers[index]), until);
        report.revocationRecoveryMs = elapsed(start);
      });
    },

    async results(prefix, indexes) {
      await step(prefix + '_VOICE_POST_GAME_GROUP_MEDIA', async () => {
        const players = indexes.map(index => browsers[index]);
        await Promise.all(players.map(browser => enabled(browser, until)));
        await allAudio(players, until);
      });
    },
  };
}
