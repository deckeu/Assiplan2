// Measures latency, download and upload over HTTPS. Cloudflare's public speed endpoints come first;
// when they refuse (they limit how much each connection may test), the nearest LibreSpeed server takes over.
// Runs in a worker so heavy traffic never stalls the gauge or the video.
import backups from './backup-servers.json';
const CF = 'https://speed.cloudflare.com';
const STREAMS = 6, DURATION = 10000, RAMP = 2500, WINDOW = 800;
const UP_CHUNK = 20e6, MAX_FAILURES = 6;
class Refused extends Error {}
const cloudflare = { name: 'Cloudflare', ping: `${CF}/__down?bytes=0`, down: `${CF}/__down?bytes=50000000`, up: `${CF}/__up?` };

async function nearestBackup() {
  const probe = async s => {
    const url = `${s.ping}?cors=true`;
    for (let i = 0; i < 2; i++) { // the second request skips connection setup
      const t = performance.now();
      const r = await fetch(`${url}&n=${Math.random()}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
      if (!r.ok) throw new Error();
      await r.arrayBuffer(); s = { ...s, ms: performance.now() - t };
    }
    return s;
  };
  const up = (await Promise.allSettled(backups.map(probe))).filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!up.length) throw new Error('No test server could be reached. Check your connection.');
  const s = up.reduce((a, b) => a.ms < b.ms ? a : b);
  return { name: s.name, ping: `${s.ping}?cors=true`, down: `${s.down}?cors=true&ckSize=100`, up: `${s.up}?cors=true` };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];

async function latency(server) {
  if (server === cloudflare) fetch(`${CF}/cdn-cgi/trace`).then(r => r.text()).then(s => postMessage({ type: 'server', name: `Cloudflare ${s.match(/colo=(\w+)/)?.[1] || ''}` })).catch(() => {});
  else postMessage({ type: 'server', name: server.name });
  const times = [];
  for (let i = 0; i < 13; i++) {
    const t = performance.now();
    const r = await fetch(`${server.ping}&n=${Math.random()}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const wall = performance.now() - t;
    if (!r.ok) throw new Error(`Server answered ${r.status}`);
    await r.arrayBuffer();
    if (i === 0) continue; // the first request includes DNS and TLS setup
    // Take out the time the server says it spent thinking.
    let busy = 0;
    for (const m of (r.headers.get('server-timing') || '').matchAll(/cfSpeed\w+;dur=([\d.]+)/g)) busy += +m[1];
    times.push(busy < wall ? wall - busy : wall);
    postMessage({ type: 'ping', ms: median(times) });
  }
  const jitter = times.slice(1).reduce((s, t, i) => s + Math.abs(t - times[i]), 0) / (times.length - 1);
  return { ping: median(times), jitter };
}

async function transfer(phase, stream, server) {
  const ctl = new AbortController();
  const state = { bytes: 0, done: false, lastError: null, failures: 0 };
  const start = performance.now();
  const points = [{ t: 0, b: 0 }];
  const workers = Array.from({ length: STREAMS }, async () => {
    while (!state.done) {
      try { await stream(state, ctl.signal, server); state.failures = 0; }
      catch (e) { if (!state.done) { state.lastError = e; await sleep(400 * 2 ** Math.min(4, state.failures++ / STREAMS)); } }
    }
  });
  let idleSince = start, seen = 0;
  while (true) {
    await sleep(80);
    const now = performance.now(), t = now - start;
    points.push({ t, b: state.bytes });
    if (state.bytes !== seen) { seen = state.bytes; idleSince = now; }
    // The first upload bytes only fill the system's send buffer, so skip them.
    const skip = phase === 'up' ? 700 : 0;
    const from = points.findLast(p => t - p.t >= WINDOW && p.t >= skip) || points.find(p => p.t >= skip);
    if (from && from.t < t) postMessage({ type: 'sample', phase, mbps: (state.bytes - from.b) * 8 / (t - from.t) / 1000, progress: t / DURATION, bytes: state.bytes });
    if (state.failures >= MAX_FAILURES) { state.done = true; ctl.abort(); throw new Refused('The test server refused the transfer'); }
    if (now - idleSince > 7000) { state.done = true; ctl.abort(); throw state.lastError || new Error('The connection stalled'); }
    if (t >= DURATION) break;
  }
  state.done = true;
  ctl.abort();
  await Promise.allSettled(workers);
  const a = points.find(p => p.t >= RAMP), z = points.at(-1);
  return { mbps: (z.b - a.b) * 8 / (z.t - a.t) / 1000, bytes: z.b };
}

async function downStream(state, signal, server) {
  const r = await fetch(`${server.down}&n=${Math.random()}`, { cache: 'no-store', signal });
  if (!r.ok) throw new Error(`Server answered ${r.status}`);
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    if (!state.done) state.bytes += value.length;
  }
}

let payload;
function upStream(state, signal, server) {
  if (!payload) {
    const mb = new Uint8Array(1e6);
    for (let i = 0; i < mb.length; i += 65536) crypto.getRandomValues(mb.subarray(i, Math.min(i + 65536, mb.length)));
    payload = new Blob(Array(UP_CHUNK / 1e6).fill(mb), { type: 'text/plain' });
  }
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    let sent = 0;
    const count = n => { if (!state.done && n > sent) { state.bytes += n - sent; sent = n; } };
    x.open('POST', `${server.up}&n=${Math.random()}`);
    x.upload.onprogress = e => count(e.loaded);
    x.onload = () => x.status < 300 ? (count(UP_CHUNK), resolve()) : reject(new Error(`Server answered ${x.status}`));
    x.onerror = () => reject(new Error('Upload connection failed'));
    x.onabort = () => resolve();
    signal.addEventListener('abort', () => x.abort(), { once: true });
    x.send(payload);
  });
}

async function run(server) {
  postMessage({ type: 'phase', phase: 'ping' });
  const lat = await latency(server);
  postMessage({ type: 'latency', ...lat });
  postMessage({ type: 'phase', phase: 'down' });
  const down = await transfer('down', downStream, server);
  postMessage({ type: 'down', mbps: down.mbps });
  postMessage({ type: 'phase', phase: 'up' });
  const up = await transfer('up', upStream, server);
  postMessage({ type: 'done', ...lat, down: down.mbps, up: up.mbps, bytes: down.bytes + up.bytes });
}

onmessage = async ({ data }) => {
  try {
    if (!data.skipCloudflare) {
      try { return await run(cloudflare); }
      catch (e) { postMessage({ type: 'switching', refused: e instanceof Refused }); }
    } else postMessage({ type: 'phase', phase: 'ping' });
    await run(await nearestBackup());
  } catch (e) {
    postMessage({ type: 'error', message: e.name === 'TimeoutError' ? 'The server took too long to answer' : e.message === 'Failed to fetch' ? 'The test server could not be reached' : e.message });
  }
};
