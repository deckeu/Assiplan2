import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './style.css';
import { drawGauge, COLORS } from './gauge.js';
import { Buggy } from './buggy.js';
import { VideoClip, builtInClip, builtInUpload, BUNDLED, NO_ALPHA, loadClip, saveClip, saveSettings, deleteClip, stats } from './clip.js';
import { makeCutout, seek } from './cutout.js';

const ONE_X = { down: 100, up: 30 }; // Mbps at which the clip plays at normal speed
const $ = id => document.getElementById(id);
const fmt = v => v >= 100 ? Math.round(v).toString() : v.toFixed(1);

/* ---------- gauge loop ---------- */
const canvas = $('gauge'), ctx = canvas.getContext('2d');
// clip: the chosen one. extra: a second clip that takes over for one phase, extraPhase.
let clip = null, extra = null, extraPhase = null, active = null, worker = null, phase = 'idle', playing = false, ending = false;
let target = 0, shown = 0, open = 0, spin = 0, prev = 0, wake = null;
// Proportional up to 1×, then a gentler curve: 4.5 times the 1× speed (450 Mbps down) plays at 3×.
const CURVE = Math.log(3) / Math.log(4.5);
const rate = () => { const x = ONE_X[phase] ? shown / ONE_X[phase] : 0; return x > 1 ? x ** CURVE : x; };

function frame(now) {
  const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
  shown += (target - shown) * (1 - Math.exp(-dt * 6));
  if (target === 0 && shown < 0.05) shown = 0;
  open += ((playing ? 1 : 0) - open) * (1 - Math.exp(-dt * (playing ? 5 : 14)));
  if (playing) { const r = ending ? 1 : rate(); active.setRate(r); active.tick(dt); spin += dt * Math.min(2.5, 0.08 + r * 0.35); $('rate').textContent = ending ? '' : `${r.toFixed(1)}×`; }
  const box = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
  const W = Math.round(box.width * d), H = Math.round(box.height * d);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  if (W && H) drawGauge(ctx, W, H, { mbps: shown, phase, open, spin, drawClip: playing ? active.draw.bind(active) : null });
  if (worker) $('num').textContent = fmt(shown);
  requestAnimationFrame(frame);
}
requestAnimationFrame(t => { prev = t; frame(t); });

/* ---------- test run ---------- */
function setPhase(p) {
  phase = p; target = shown = 0;
  $('phase').textContent = { ping: 'Checking ping', down: 'Download', up: 'Upload' }[p];
  $('phase').style.color = COLORS[p];
  if (!ONE_X[p]) return;
  const next = extra && p === extraPhase ? extra : clip;
  if (playing && next === active) return;
  if (playing) { active.stop(); open = 0; } // the portal opens again on the other clip
  active = next; playing = true; active.start();
}
function closePortal() {
  if (playing) { playing = false; active.stop(); }
  ending = false; $('openClip').disabled = false;
}
function finish(message, completed) {
  worker?.terminate(); worker = null;
  if (completed && playing && active.endingAt != null) { ending = true; active.playEnding(closePortal); }
  else closePortal();
  target = 0; phase = 'idle';
  wake?.release().catch(() => {}); wake = null;
  $('rate').textContent = ''; $('phase').textContent = message; $('phase').style.color = '';
  $('go').textContent = 'Test again';
}
function start() {
  closePortal();
  for (const id of ['ping', 'jitter', 'down', 'up']) $(id).textContent = '–';
  $('go').textContent = 'Stop'; $('openClip').disabled = true;
  navigator.wakeLock?.request('screen').then(w => worker ? wake = w : w.release()).catch(() => {});
  worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' });
  worker.onerror = e => { console.error(e); finish('The test could not start'); };
  worker.onmessage = ({ data: m }) => {
    if (m.type === 'phase') setPhase(m.phase);
    else if (m.type === 'sample') target = m.mbps;
    else if (m.type === 'ping') $('ping').textContent = Math.round(m.ms);
    else if (m.type === 'latency') $('jitter').textContent = m.jitter.toFixed(1);
    else if (m.type === 'server') $('meta').textContent = `Server: ${m.name.trim()}. A fast line can use over 1 GB per test.`;
    else if (m.type === 'switching') {
      // Respect Cloudflare's limit: leave it alone for an hour.
      if (m.refused) localStorage.setItem('cfPause', Date.now() + 3600e3);
      if (playing) { playing = false; active.stop(); }
      target = shown = 0; phase = 'ping';
      for (const id of ['ping', 'jitter', 'down', 'up']) $(id).textContent = '–';
      $('rate').textContent = ''; $('phase').textContent = 'Switching to another server'; $('phase').style.color = '';
    }
    else if (m.type === 'down') $('down').textContent = fmt(m.mbps);
    else if (m.type === 'error') { finish(`Test stopped: ${m.message}`); $('num').textContent = '0.0'; }
    else if (m.type === 'done') {
      $('up').textContent = fmt(m.up);
      finish(`Done, using ${Math.round(m.bytes / 1e6)} MB of data`, true);
      $('num').textContent = fmt(m.down);
      const log = readLog(); log.unshift({ at: Date.now(), ping: m.ping, down: m.down, up: m.up });
      localStorage.setItem('log', JSON.stringify(log.slice(0, 50)));
    }
  };
  worker.postMessage({ skipCloudflare: Date.now() < +localStorage.getItem('cfPause') });
}
$('go').onclick = () => { if (!worker) { clip.unlock(); extra?.unlock(); } if (worker) { finish('Stopped'); $('num').textContent = '0.0'; } else start(); };

/* ---------- history ---------- */
const readLog = () => { try { return JSON.parse(localStorage.getItem('log')) || []; } catch { return []; } };
function renderLog() {
  const log = readLog(), t = document.createElement('table');
  $('clearLog').hidden = !log.length;
  if (!log.length) return $('log').replaceChildren('No tests yet.');
  const row = (cells, tag) => { const r = t.insertRow(); for (const c of cells) { const e = document.createElement(tag); e.textContent = c; r.append(e); } };
  row(['When', 'Ping', 'Down', 'Up'], 'th');
  for (const r of log) row([new Date(r.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }), Math.round(r.ping), fmt(r.down), fmt(r.up)], 'td');
  $('log').replaceChildren(t);
}
$('openLog').onclick = () => { renderLog(); $('logDlg').showModal(); };
$('clearLog').onclick = () => { localStorage.removeItem('log'); renderLog(); };
$('closeLog').onclick = () => $('logDlg').close();

/* ---------- clip import ---------- */
let job = 0;
const builtInCut = () => localStorage.getItem('builtInCut') !== 'no';
const showCut = () => { $('cut').checked = clip.record.builtIn ? builtInCut() : clip.record.useCutout; };
const BUILT_IN = BUNDLED ? 'Half a Golf for download, Fantozzi for upload (built in)' : 'Buggy (built in)';
// Built in: the Golf for download, Fantozzi for upload. A chosen video can also leave download to the Golf.
async function loadExtra(record) {
  extra?.dispose(); extra = null;
  if (record ? !record.uploadOnly : !BUNDLED) return;
  extraPhase = record ? 'down' : 'up';
  extra = await (record ? builtInClip(builtInCut()) : builtInUpload())
    .catch(e => { console.error('Built-in clip could not be loaded', e); return null; });
}
// Clip changes run one at a time, in the order they were made.
let queue = Promise.resolve();
const inTurn = job => queue = queue.catch(() => {}).then(async () => {
  $('go').disabled = true;
  try { closePortal(); return await job(); } finally { $('go').disabled = !clip; }
});
const use = record => inTurn(async () => {
  const next = record ? await new VideoClip(record).ready() : await builtInClip(builtInCut());
  clip?.dispose(); clip = next; await loadExtra(record);
  $('clipName').textContent = record ? record.name : BUILT_IN;
  $('reset').hidden = $('endRow').hidden = $('upRow').hidden = !record;
  $('uploadOnly').checked = !!record?.uploadOnly;
  $('ending').value = record?.ending || 0;
  showCut();
});
const busy = on => { $('pick').disabled = $('reset').disabled = $('cut').disabled = on; $('prog').hidden = !on; $('closeClip').textContent = on ? 'Cancel' : 'Close'; };

async function importClip(blob, name, useCutout) {
  const mine = ++job;
  busy(true); $('prog').value = 0; $('clipMsg').textContent = 'Opening video';
  const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto', src: URL.createObjectURL(blob) });
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('This video format is not supported')); });
    if (!isFinite(v.duration)) { await seek(v, 1e7); await seek(v, 0); } // recordings without a stored length
    let cutout = null;
    if (useCutout) {
      $('clipMsg').textContent = 'Cutting out the vehicle. This takes a few minutes for a long clip, once.';
      cutout = await makeCutout(v, p => { $('prog').value = p; }, () => mine !== job);
      if (!cutout) return;
    }
    const old = clip?.record, record = { blob, name, useCutout, cutout, ending: old?.blob === blob ? old.ending : 0, uploadOnly: old?.blob === blob && !!old.uploadOnly };
    await saveClip(record); await use(record);
    $('clipMsg').textContent = !cutout ? 'Ready.' : cutout.found
      ? `Ready. Vehicle found in ${Math.round(cutout.found / cutout.count * 100)}% of the clip; the rest shows the full picture.`
      : 'No vehicle or person was found, so the full picture will play.';
  } catch (e) { console.error(e); if (mine === job) $('clipMsg').textContent = `Could not use this video: ${e.message}`; }
  finally { URL.revokeObjectURL(v.src); if (mine === job) busy(false); }
}
let golfCut = null; // the Golf's own background setting when the dialog opened
$('openClip').onclick = () => { golfCut = localStorage.getItem('builtInCut'); $('clipMsg').textContent = NO_ALPHA && clip?.record.builtIn ? 'This browser always shows the built-in Golf with its scenery. The box applies to videos you choose.' : ''; $('clipDlg').showModal(); };
$('pick').onclick = () => $('file').click();
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  // The box was set for the new video, so give the Golf its own setting back.
  if (clip?.record.builtIn) golfCut === null ? localStorage.removeItem('builtInCut') : localStorage.setItem('builtInCut', golfCut);
  importClip(f, f.name, $('cut').checked); };
$('reset').onclick = async () => { await deleteClip(); await use(null); $('clipMsg').textContent = ''; };
$('cut').onchange = async () => {
  const r = clip?.record; if (!r) return;
  if (r.builtIn) {
    localStorage.setItem('builtInCut', $('cut').checked ? 'yes' : 'no');
    if (BUNDLED) { $('cut').disabled = true; try { await use(null); } finally { $('cut').disabled = false; } }
    return;
  }
  if ($('cut').checked && !r.cutout) return importClip(r.blob, r.name, true);
  r.useCutout = $('cut').checked; await saveSettings(r);
};
$('uploadOnly').onchange = async () => {
  const r = clip?.record; if (!r || r.builtIn) return;
  r.uploadOnly = $('uploadOnly').checked;
  $('uploadOnly').disabled = true;
  try { await inTurn(() => loadExtra(r)); await saveSettings(r); } finally { $('uploadOnly').disabled = false; }
};
$('ending').onchange = async () => {
  const r = clip?.record; if (!r || r.builtIn) return;
  const max = isFinite(clip.video.duration) ? clip.video.duration : 0;
  r.ending = Math.min(max, Math.max(0, +$('ending').value || 0));
  $('ending').value = +r.ending.toFixed(1);
  await saveSettings(r);
};
$('clipDlg').onclose = () => { if (!$('prog').hidden) { job++; busy(false); if (clip) showCut(); } };
$('closeClip').onclick = () => $('clipDlg').close();
// Add ?debug to the address to see why a clip stutters on a device that is not at hand.
if (new URLSearchParams(location.search).has('debug')) {
  const out = document.body.appendChild(document.createElement('pre'));
  out.id = 'debug';
  let frames = 0, slowest = 0, last = performance.now(), seen = -1, moved = last, freezes = 0, longest = 0, frozen = false;
  const watch = now => {
    frames++; slowest = Math.max(slowest, now - last); last = now;
    const t = playing ? active.video?.currentTime : null;
    if (t == null || t !== seen) { seen = t; moved = now; frozen = false; }
    else { longest = Math.max(longest, now - moved); if (now - moved > 250 && !frozen) { frozen = true; freezes++; } }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
  setInterval(() => {
    const v = active?.video;
    out.textContent = `clip ${v ? `${v.currentTime.toFixed(1)}s ${v.playbackRate.toFixed(2)}x ready ${v.readyState}${v.muted ? ' muted' : ''}` : '-'}\nfreezes ${freezes} longest ${Math.round(longest)} ms\nspeed changes ${stats.rates} waits ${stats.waits} stalls ${stats.stalls}\npauses ${stats.pauses} restarts ${stats.restarts} ${stats.refused}\nscreen ${frames} fps, slowest ${Math.round(slowest)} ms`;
    frames = slowest = 0;
  }, 1000);
}
$('site').hidden = !__WEBSITE__;
$('phase').textContent = 'Loading the clip';
$('reset').hidden = true; $('go').disabled = true; $('clipName').textContent = BUILT_IN;
const ready = () => { $('phase').textContent = 'Ready when you are'; };
loadClip().then(use).catch(e => { console.error('Saved clip could not be loaded', e); return use(null); })
  .catch(e => { console.error('Built-in clip could not be loaded', e); clip = new Buggy(); $('clipName').textContent = 'Buggy'; $('go').disabled = false; })
  .then(ready);
