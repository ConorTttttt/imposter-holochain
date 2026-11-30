// Read only instantiation errors from the stock HWC worker through loopback CDP.
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

function readInstantiationError() {
  const chain = [];
  for (let error = this; error instanceof Error && chain.length < 5; error = error.cause) {
    const name = ['RibosomeError', 'Error', 'LinkError', 'RuntimeError', 'CompileError', 'RangeError', 'TypeError']
      .includes(error.name) ? error.name : 'Error';
    // Engine-generated instantiation errors can name static WASM imports.
    // Discard arbitrary application errors and all URLs/paths in stack frames.
    const message = error.message === 'Failed to instantiate WASM module' ||
      (error.message.startsWith('WebAssembly.instantiate():') &&
       /^[ A-Za-z0-9_.#()\[\]:=,'"`!-]{1,280}$/.test(error.message))
      ? error.message : null;
    const stack = typeof error.stack === 'string'
      ? error.stack.split('\n').slice(1).flatMap(frame =>
        frame.match(/ribosome-worker\.js:\d+:\d+/)?.[0] ?? []).slice(0, 12) : [];
    chain.push({name, message, stack});
  }
  return chain[0]?.message === 'Failed to instantiate WASM module' ? chain : [];
}

export async function observeHwcWorker(profile, destination) {
  const portFile = join(profile, 'DevToolsActivePort');
  let address;
  for (let attempt = 0; attempt < 20; attempt++) {
    address = (await readFile(portFile, 'utf8').catch(() => '')).match(/^(\d{1,5})\s+(\/devtools\/browser\/[a-f0-9-]+)\s*$/);
    if (address) break;
    await delay(100);
  }
  const report = {attachedWorkers: 0, detachedWorkers: 0, instantiationErrors: []};
  const save = () => writeFile(destination, JSON.stringify(report, null, 2) + '\n', {mode: 0o600});
  if (!address) {
    await save();
    return () => {};
  }

  const socket = new WebSocket('ws://127.0.0.1:' + address[1] + address[2]);
  let id = 0;
  const pending = new Map();
  const sessions = new Set();
  const offscreenSessions = new Set();
  const offscreenTargets = new Set();
  const send = (method, params = {}, sessionId) => new Promise(resolve => {
    if (socket.readyState !== WebSocket.OPEN) return resolve(null);
    const serial = ++id;
    const timer = setTimeout(() => {
      pending.delete(serial);
      resolve(null);
    }, 3000);
    pending.set(serial, result => {
      clearTimeout(timer);
      resolve(result);
    });
    socket.send(JSON.stringify({id: serial, method, params, sessionId}));
  });
  socket.addEventListener('message', async ({data}) => {
    try {
      const event = JSON.parse(data);
      if (event.id) {
        pending.get(event.id)?.(event.result ?? null);
        pending.delete(event.id);
      } else if (['Target.targetCreated', 'Target.targetInfoChanged'].includes(event.method)) {
        const {targetId, type, url} = event.params.targetInfo;
        if (type !== 'background_page' || !/^chrome-extension:\/\/[a-p]{32}\/offscreen\/offscreen\.html(?:\?|$)/.test(url) ||
            offscreenTargets.has(targetId)) return;
        offscreenTargets.add(targetId);
        const attached = await send('Target.attachToTarget', {targetId, flatten: true});
        if (!attached) return;
        offscreenSessions.add(attached.sessionId);
        await send('Target.setAutoAttach', {autoAttach: true, waitForDebuggerOnStart: false, flatten: true,
          filter: [{type: 'worker'}]}, attached.sessionId);
      } else if (event.method === 'Target.attachedToTarget' && offscreenSessions.has(event.sessionId) &&
                 event.params.targetInfo.type === 'worker') {
        sessions.add(event.params.sessionId);
        report.attachedWorkers++;
        await send('Runtime.enable', {}, event.params.sessionId);
      } else if (event.method === 'Target.detachedFromTarget' && sessions.delete(event.params.sessionId)) {
        report.detachedWorkers++;
      } else if (event.method === 'Runtime.consoleAPICalled' && sessions.has(event.sessionId) &&
                 event.params.type === 'error' && report.instantiationErrors.length < 5 &&
                 event.params.stackTrace?.callFrames.some(frame => /\/offscreen\/ribosome-worker\.js(?:\?|$)/.test(frame.url))) {
        for (const arg of event.params.args) {
          if (arg.subtype !== 'error' || !arg.objectId || !arg.description?.includes('Failed to instantiate WASM module')) continue;
          const captured = await send('Runtime.callFunctionOn', {objectId: arg.objectId,
            functionDeclaration: readInstantiationError.toString(), returnByValue: true, silent: true}, event.sessionId);
          const chain = captured?.result?.value;
          if (chain?.length && report.instantiationErrors.length < 5) report.instantiationErrors.push(chain);
        }
      }
    } catch {
      report.captureError = true;
    }
  });
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 3000);
    for (const event of ['open', 'error']) socket.addEventListener(event, () => {
      clearTimeout(timer);
      resolve();
    }, {once: true});
  });
  if (socket.readyState === WebSocket.OPEN)
    await send('Target.setDiscoverTargets', {discover: true, filter: [{}]});
  return async () => {
    if (socket.readyState <= WebSocket.OPEN) socket.close();
    await save();
  };
}
