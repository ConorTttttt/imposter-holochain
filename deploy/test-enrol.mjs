/** Prove enrolment through installed, origin-approved HWC on a disposable Chromium profile. */
import assert from 'node:assert/strict';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (![3, 4].includes(process.argv.length)) throw Error('Supply the pinned HWC checkout and optional disposable proof output.');
const repo = fileURLToPath(new URL('../', import.meta.url));
const hwc = resolve(process.argv[2]);
const { chromium } = createRequire(join(hwc, 'package.json'))('@playwright/test');
const extension = join(hwc, 'packages/extension/dist-chrome');
const scratch = await mkdtemp(join(tmpdir(), 'imposter-enrol-'));
const proofOutput = process.argv[3];
const hostname = proofOutput ? 'game-lab.test' : 'imposter-enrol.test';
let context;
let server;
try {
  const keyPath = join(scratch, 'test.key');
  const certPath = join(scratch, 'test.crt');
  const openssl = spawnSync('openssl', ['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-nodes', '-x509', '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=' + hostname,
    '-addext', 'subjectAltName=DNS:' + hostname]);
  assert.equal(openssl.status, 0, 'Could not generate a test HTTPS certificate');
  const key = await readFile(keyPath);
  const cert = await readFile(certPath);
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const testPin = createHash('sha256').update(spki).digest('base64');
  const nonce = randomBytes(32).toString('hex');
  const site = join(repo, 'release/browser-alpha/frontend');
  const html = await readFile(join(site, 'browser-setup.html'));
  const setup = await readFile(join(site, 'browser-setup.js'), 'utf8');
  const enrol = await readFile(join(repo, 'deploy/enrol.js'), 'utf8');
  const js = setup + '\nconst HOST_CHALLENGE = ' + JSON.stringify(nonce) + ';\n' + enrol;
  server = createServer({ key, cert }, (request, response) => {
    if (request.url === '/browser-setup.html') response.writeHead(200, { 'content-type': 'text/html' }).end(html);
    else if (request.url === '/browser-setup.js') response.writeHead(200, { 'content-type': 'application/javascript' }).end(js);
    else response.writeHead(404).end();
  });
  await new Promise((ready, fail) => server.once('error', fail).listen(proofOutput ? 27443 : 0, '127.0.0.1', ready));
  const origin = 'https://' + hostname + ':' + server.address().port;
  context = await chromium.launchPersistentContext(join(scratch, 'profile'), {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--host-resolver-rules=MAP ' + hostname + ' 127.0.0.1', '--no-proxy-server',
      '--ignore-certificate-errors-spki-list=' + testPin],
  });
  const page = context.pages()[0] || await context.newPage();
  await page.goto(origin + '/browser-setup.html');
  await page.waitForFunction(() => globalThis.holochain?.isWebConductor);
  assert(await page.evaluate(() => window.isSecureContext));
  const sign = page.getByRole('button', { name: 'Copy signed host identity' });
  await sign.click();
  assert.match(await page.locator('#status').textContent(), /approve/);
  const opened = context.waitForEvent('page', { timeout: 20000 });
  await page.locator('#connect').click();
  const authorize = await opened;
  await authorize.waitForURL('chrome-extension://**/popup/authorize.html**');
  await authorize.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.waitForFunction(() => /^uhCAk/.test(document.querySelector('#public-key').value));
  await sign.click();
  const field = page.getByRole('textbox', { name: 'Signed public host identity' });
  await field.waitFor();
  const proof = await field.inputValue();
  const verify = spawnSync('python3', ['-c', `
import json
import sys
sys.path.insert(0, "deploy")
from releases import verify_host_proof
test = json.load(sys.stdin)
verify_host_proof(test["proof"], test["origin"], test["nonce"])
`], { cwd: repo, input: JSON.stringify({ origin, nonce, proof }), encoding: 'utf8' });
  assert.equal(verify.status, 0, 'Installer rejected the signed HWC challenge');
  if (proofOutput) {
    await writeFile(proofOutput, JSON.stringify({ origin, nonce, proof }), { mode: 0o600, flag: 'wx' });
  }
  console.log('Chromium approved the HTTPS origin and the installer verified its genuine HWC host signature.');
} finally {
  await context?.close();
  server?.close();
  await rm(scratch, { recursive: true, force: true });
}
