import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const [ui, expectedDna, portA, portB, output] = process.argv.slice(2);
const require = createRequire(resolve(ui, 'package.json'));
const {AdminWebsocket, encodeHashToBase64, decodeHashFromBase64} =
  await import(pathToFileURL(require.resolve('@holochain/client')).href);

const dna = decodeHashFromBase64(expectedDna);
const full = arc => arc?.[0] === 0 && arc?.[1] === 0xffffffff;

async function readings(port) {
  const admin = await AdminWebsocket.connect({url: new URL('ws://127.0.0.1:' + port), defaultTimeout: 6000});
  try {
    const [cells, metrics, stats, agents] = await Promise.all([
      admin.listCellIds(),
      admin.dumpNetworkMetrics({dna_hash: dna, include_dht_summary: false}),
      admin.dumpNetworkStats(),
      admin.agentInfo({dna_hashes: [dna]}),
    ]);
    const exactCell = cells.length === 1 && encodeHashToBase64(cells[0][0]) === expectedDna;
    const local = metrics[expectedDna]?.local_agents ?? [];
    const exactAgent = exactCell && local.length === 1 &&
      encodeHashToBase64(local[0].agent) === encodeHashToBase64(cells[0][1]);
    return {
      exactCell, exactAgent, fullStorageArc: exactAgent && full(local[0].storage_arc),
      fullTargetArc: exactAgent && full(local[0].target_arc),
      peerUrls: stats.transport_stats.peer_urls,
      discoveredUrls: agents.map(row => JSON.parse(JSON.parse(row).agentInfo))
        .filter(peer => !peer.isTombstone && peer.url).map(peer => peer.url),
      activeConnections: stats.transport_stats.connections.length,
    };
  } finally {
    await admin.client.close();
  }
}

const start = performance.now();
do {
  const records = await Promise.allSettled([readings(portA), readings(portB)]);
  const snapshot = records.map((entry, i) => {
    if (entry.status !== 'fulfilled') return {adminRead: false};
    const {peerUrls, discoveredUrls, ...checks} = entry.value;
    const peer = records[1 - i].value;
    return {...checks, adminRead: true, discoveredOtherAuthority:
      peer?.peerUrls.some(url => discoveredUrls.includes(url)) ?? false};
  });
  await writeFile(output, JSON.stringify({authorities: snapshot, elapsedMs: Math.round(performance.now() - start)}, null, 2) + '\n');
  if (snapshot.every(row => row.exactCell && row.exactAgent && row.fullStorageArc &&
      row.fullTargetArc && row.discoveredOtherAuthority)) {
    console.log('BOTH_INSTALLED_AUTHORITIES_DISCOVERED_WITH_FULL_ARCS=PASS');
    process.exit(0);
  }
  await delay(2000);
} while (performance.now() - start < 150000);
throw Error('INSTALLED_AUTHORITY_PEER_AND_ARC_READINESS=FAIL');
