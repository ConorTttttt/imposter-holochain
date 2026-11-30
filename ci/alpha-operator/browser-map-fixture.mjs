import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(resolve(process.env.IMPOSTER_PLAYWRIGHT_FROM ?? root, "package.json"));
const { chromium, firefox } = require("playwright");
const scratch = await mkdtemp(join(tmpdir(), "imposter-map-fixture-"));
const demo = join(scratch, "map.html");
execFileSync(process.execPath, [
  join(root, "release/browser-alpha/build-gameplay-page.mjs"),
  join(root, "release/browser-alpha/frontend/browser-demo.html"), demo,
]);
const html = (await readFile(demo, "utf8")).split("const $ = id =>")[0] + `
  // Test-only input at the installed-HWC and movement-relay interfaces.
  const identities = ['Local', 'Remote', 'Friend'];
  let players = identities.map((name, seat) => ({ key: name, name, seat, color: seat, dead: false }));
  let sockets = [];
  class FixtureSocket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor() {
      super();
      sockets.push(this);
      setTimeout(() => this.receive({ready: true}), 0);
    }
    close() { this.readyState = 3; }
    send() {}
    receive(message) { this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(message)})); }
  }
  window.WebSocket = FixtureSocket;
  let delivered;
  const map = imposterBrowserMap.mountBrowserMap(sample => { delivered = sample; });
  const body = { key: 'Friend', death: [1], at: { x: 1210, y: 310 } };
  const state = { phase: 'playing', my_seat: 0, players, tasks: [{id:0}, {id:5}], my_tasks_done: [],
    tasks_done: 0, task_target: 4, player_count: 3, impostor_count: 1, bodies: [],
    kill_ready_at: 0, emergency_ready_at: 0, emergencies_left: 1,
    settings: { player_speed: 100, kill_distance: 1, crew_vision: 110, impostor_vision: 250 },
  };
  const snapshot = { lobby: 'round-one', role_commit: 'commit-one', sampled_at_ms: Date.now(),
    lights: null, comms: null, doors: [], crisis: null, expired_crisis: null,
    lights_ready_at_ms: 0, comms_ready_at_ms: 0, doors_ready_at_ms: 0, crisis_ready_at_ms: 0 };
  let role = 0;
  let scans = 0;
  const labels = new Set();
  const minimap = [];
  const context = CanvasRenderingContext2D.prototype;
  const clear = context.clearRect;
  const fillText = context.fillText;
  const arc = context.arc;
  context.clearRect = function (...args) {
    if (this.canvas.matches('#gameplay-map > canvas')) { labels.clear(); minimap.length = 0; }
    return clear.apply(this, args);
  };
  context.fillText = function (text, ...args) {
    if (this.canvas.matches('#gameplay-map > canvas') && identities.includes(text)) labels.add(text);
    return fillText.call(this, text, ...args);
  };
  context.arc = function (x, y, r, ...args) {
    if (this.canvas.matches('#gameplay-map > canvas') && this.getTransform().a === 1) {
      minimap.push([x, y, r, this.fillStyle]);
    }
    return arc.call(this, x, y, r, ...args);
  };
  function update() {
    map.update({ authenticated: true, state: {...state}, dna: 'dna', lobby: snapshot.lobby,
      sabotage: {snapshot: {...snapshot}}, identity: 'Local', sign: async () => new Uint8Array(64),
      role, hash: value => value, toBytes: Uint8Array.from.bind(Uint8Array),
      submit: async () => {}, submitScan: async () => { scans++; },
    });
  }
  window.fixture = {
    set(patch) {
      if ('role' in patch) role = patch.role;
      if ('phase' in patch) state.phase = patch.phase;
      if ('lights' in patch) snapshot.lights = patch.lights;
      if ('doors' in patch) snapshot.doors = patch.doors;
      if ('sampledAt' in patch) snapshot.sampled_at_ms = patch.sampledAt;
      if ('crewVision' in patch) state.settings.crew_vision = patch.crewVision;
      if ('dead' in patch) players[0].dead = patch.dead;
      if ('remoteDead' in patch) players[1].dead = patch.remoteDead;
      if ('bodies' in patch) state.bodies = patch.bodies ? [body] : [];
      if (patch.newRound) { snapshot.lobby = 'round-two'; snapshot.role_commit = 'commit-two'; }
      update();
    },
    remote(position) { sockets.at(-1).receive(position); },
    view() { const view = map.snapshot(); return {...view, occluded: undefined}; },
    delivered() { return delivered && {...delivered, occluded: undefined}; },
    occluded(from, to) { return map.snapshot().occluded(from, to); },
    scans: () => scans,
    frame() { return {labels: [...labels], minimap: minimap.slice()}; },
  };
  update();
</script></body></html>`;
const server = createServer((_request, response) => response.writeHead(200, {"Content-Type": "text/html"}).end(html));
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const url = "http://127.0.0.1:" + server.address().port;
try {
  for (const [name, driver, executablePath] of [
    ["Chromium", chromium, process.env.IMPOSTER_CHROMIUM_BIN],
    ["Firefox", firefox, process.env.IMPOSTER_FIREFOX_BIN],
  ]) {
    const browser = await driver.launch({executablePath});
    try {
      const page = await browser.newPage({viewport: {width: 900, height: 760}});
      page.on("pageerror", (error) => console.error(error));
      await page.clock.install();
      await page.goto(url);
      await page.clock.runFor(100);

      const set = async (patch) => {
        await page.evaluate(patch => fixture.set(patch), patch);
        await page.clock.runFor(100);
      };
      const movePeer = async (...args) => {
        await page.evaluate(position => fixture.remote(position), args);
        await page.clock.runFor(100);
      };
      const frame = () => page.evaluate(() => fixture.frame());
      const view = () => page.evaluate(() => fixture.view());
      const delivered = () => page.evaluate(() => fixture.delivered());
      const bridgeOccluded = () => page.evaluate(() => fixture.occluded({x: 1200, y: 273}, {x: 1200, y: 315}));
      const labels = async (expected) => {
        const drawn = await frame();
        assert.deepEqual(drawn.labels, expected);
        assert.deepEqual(await page.locator("#movement-players li").allTextContents(),
          expected.map(label => label === "Local" ? "Local (you)" : label));
        // Radius 3 belongs to the local player. Radius 2 is used by the
        // emergency marker and every visible remote player.
        assert.equal(drawn.minimap.filter(arc => arc[2] === 1.5).length, 2);
        assert.equal(drawn.minimap.filter(arc => arc[2] === 3).length, 1);
        assert.equal(drawn.minimap.filter(arc => arc[2] === 2).length, expected.length);
      };
      const hold = async (key, ms) => {
        await page.locator("#gameplay-map > canvas").focus();
        await page.keyboard.down(key);
        await page.clock.runFor(ms);
        await page.keyboard.up(key);
        await page.clock.runFor(100);
      };

      await movePeer("Remote", 1340, 200);
      await labels(["Local"]);
      await set({role: 1});
      await labels(["Local", "Remote"]);
      await set({role: 0, crewVision: 170});
      await labels(["Local", "Remote"]);
      await set({lights: "active"});
      await labels(["Local"]);
      await set({lights: null});
      await movePeer("Remote", 1250, 320);
      await labels(["Local"]); // Bridge wall
      await movePeer("Remote", 1200, 320);
      await labels(["Local", "Remote"]); // doorway
      await set({bodies: true});
      assert.equal(await page.locator("#report-body").isVisible(), false); // out of reach
      await set({bodies: false});
      // A browser that observes the native start late gets only the remainder.
      await set({sampledAt: 9_500, doors: [{room: 0, until_ms: 10_000}]});
      assert.ok((await view()).closedDoors.length);
      assert.equal(await bridgeOccluded(), true);
      await labels(["Local"]);
      await page.clock.runFor(430);
      assert.equal((await view()).closedDoors.length, 0);
      assert.equal(await bridgeOccluded(), false);
      await labels(["Local", "Remote"]);
      await movePeer("Remote", 1340, 200, true);
      await labels(["Local"]);
      assert.equal((await delivered()).players[1].inVent, true);
      await page.clock.runFor(3_500);
      assert.deepEqual((await delivered()).players[1], {agent: "Remote", dead: false, position: null, inVent: false});
      await set({remoteDead: true});
      await movePeer("Remote", 1340, 200);
      await labels(["Local"]);
      await set({dead: true});
      await labels(["Local", "Remote"]);
      assert.equal((await view()).visionRadius, null);
      await hold("w", 850);
      assert.ok((await view()).players[0].position.y < 60, "ghost crossed the Bridge wall");
      const ghostStep = async (axis, target) => {
        const distance = target - (await view()).players[0].position[axis];
        await hold(axis === "x" ? (distance < 0 ? "a" : "d") : (distance < 0 ? "w" : "s"),
          Math.round(Math.abs(distance) * 1000 / 192));
      };
      await ghostStep("x", 630);
      await ghostStep("y", 730);
      await page.locator("#open-vitals").click();
      await page.clock.runFor(100);
      assert.deepEqual(await page.locator("#map-station li").allTextContents(),
        ["Local · Deceased", "Remote · Deceased", "Friend · Disconnected"]);
      await page.locator("#map-station button").click();
      await ghostStep("x", 400);
      await ghostStep("y", 890);
      await page.locator("#use-console").click();
      const scan = page.locator('[data-mg="scan"]');
      assert.equal(await scan.textContent(), "Scanning…");
      await page.clock.runFor(2300);
      assert.equal(await scan.textContent(), "Confirm public scan");
      await scan.evaluate(button => button.click());
      assert.equal(await page.evaluate(() => fixture.scans()), 0);
      await scan.click();
      assert.equal(await page.evaluate(() => fixture.scans()), 1);
      await ghostStep("y", 1500);
      await page.locator("#open-cameras").click();
      assert.equal(await page.getByRole("dialog").getByRole("heading").textContent(), "Security cameras");
      assert.equal(await page.locator("#map-station canvas").isVisible(), true);
      await page.locator("#map-station button").click();

      await set({dead: false, remoteDead: false, bodies: false, role: 0, newRound: true});
      await hold("a", 1030);
      await hold("s", 295);
      assert.equal(await page.locator("#use-vent").isVisible(), false);
      await set({role: 1});
      assert.equal(await page.locator("#use-vent").isEnabled(), true);
      await hold("f", 25);
      assert.equal((await view()).players[0].inVent, true);
      assert.deepEqual(await page.locator("#vent-links button").allTextContents(), ["Shields Control"]);
      await page.locator("#vent-links button").click();
      await page.clock.runFor(100);
      assert.deepEqual((await view()).players[0].position, {x: 390, y: 540});
      assert.deepEqual(await page.locator("#vent-links button").allTextContents(), ["Navigator Bridge", "Weapons Control"]);
      await hold("f", 25);
      assert.equal((await view()).players[0].inVent, false);
      await hold("f", 25);
      assert.equal((await view()).players[0].inVent, true);
      await set({phase: "meeting"});
      assert.equal((await view()).players[0].inVent, false);
      assert.equal((await delivered()).phase, "meeting");
      assert.ok((await delivered()).players.every(player => player.position === null && !player.inVent));
      await set({phase: "playing"});
      assert.equal((await view()).players[0].inVent, false);
      assert.deepEqual((await view()).players[0].position, {x: 390, y: 540});
      await hold("f", 25);
      await set({dead: true});
      assert.equal((await view()).players[0].inVent, false);
      assert.equal((await delivered()).players[0].dead, true);
      assert.equal(await page.locator("#use-vent").isVisible(), false);

      await page.setViewportSize({width: 360, height: 720});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
      assert.ok((await page.locator("#gameplay-map > canvas").boundingBox()).width < 360);
      await page.reload();
      await page.clock.runFor(150);
      assert.deepEqual((await view()).players[0].position, {x: 1200, y: 200});
      assert.equal((await view()).players[0].inVent, false);
      console.log(name + " map fixture passed");
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
  await rm(scratch, {recursive: true, force: true});
}
