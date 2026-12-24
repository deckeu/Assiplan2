import { Buggy } from './buggy.js';
import { picture } from './picture.js';
import { SmoothClip, canPlaySmoothly } from './smooth.js';
// Plays the user's own video file, optionally cut out with precomputed masks.
// Firefox silences video below 0.25×. Down there the sound plays through Web Audio instead.
const SEPARATE_AUDIO = /firefox/i.test(navigator.userAgent), QUIET_BELOW = 0.3;

// iPhones and Safari interrupt picture and sound at every speed change, so there it changes rarely and in clear steps.
const APPLE = navigator.vendor.startsWith('Apple');
const RATE_EVERY = APPLE ? 2000 : 330, RATE_STEP = APPLE ? 0.2 : 0.015;
// Counters for the ?debug view.
export const stats = { rates: 0, pauses: 0, waits: 0, stalls: 0, restarts: 0, refused: '' };

class Soundtrack {
  constructor(buffer) { this.buffer = buffer; }
  unlock() { this.ctx ??= new AudioContext(); this.ctx.resume().catch(() => {}); }
  position() { return (this.offset + (this.ctx.currentTime - this.mark) * this.rate) % this.buffer.duration; }
  play(offset, rate) {
    this.stop(); this.unlock();
    this.source = this.ctx.createBufferSource();
    this.source.buffer = this.buffer; this.source.loop = true; this.source.playbackRate.value = rate;
    this.source.connect(this.ctx.destination); this.source.start(0, offset);
    this.offset = offset; this.mark = this.ctx.currentTime; this.rate = rate;
  }
  setRate(rate) {
    if (!this.source) return;
    this.offset = this.position(); this.mark = this.ctx.currentTime; this.rate = rate;
    this.source.playbackRate.setValueAtTime(rate, this.mark);
  }
  // Follow the picture when the two drift apart by more than a third of a second of clip per 1× of speed.
  follow(time) {
    if (!this.source) return;
    const d = Math.abs(this.position() - time), off = Math.min(d, this.buffer.duration - d);
    if (off > 0.35 * Math.max(1, this.rate)) this.play(time, this.rate);
  }
  stop() { this.source?.stop(); this.source = null; }
}

export function fillPortal(ctx, image, w, h, cx, cy, R, open) {
  const s = 2 * R / Math.min(w, h);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R * open, 0, 7); ctx.clip();
  ctx.drawImage(image, cx - w * s / 2, cy - h * s / 2, w * s, h * s);
  ctx.restore();
}

export class VideoClip {
  constructor(record) {
    this.record = record;
    this.video = Object.assign(document.createElement('video'), { src: URL.createObjectURL(record.blob), loop: true, playsInline: true, preload: 'auto' });
    this.time = 0;
    // Safari can suspend a playing video that is not part of the page.
    if (APPLE) {
      Object.assign(this.video.style, { position: 'fixed', left: 0, top: 0, width: '2px', height: '2px', opacity: 0.01, pointerEvents: 'none' });
      this.video.setAttribute('aria-hidden', 'true'); document.body.append(this.video);
    }
    for (const [event, key] of [['ratechange', 'rates'], ['pause', 'pauses'], ['waiting', 'waits'], ['stalled', 'stalls']])
      this.video.addEventListener(event, () => stats[key]++);
    const cut = record.cutout;
    if (cut?.found) {
      this.maskCanvas = new OffscreenCanvas(cut.w, cut.h);
      this.maskImage = new ImageData(cut.w, cut.h);
      this.layer = new OffscreenCanvas(8, 8);
    }
  }
  async ready() {
    if (SEPARATE_AUDIO) try {
      const decoder = new OfflineAudioContext(2, 48000, 48000);
      this.sound = new Soundtrack(await decoder.decodeAudioData(await this.record.blob.arrayBuffer()));
    } catch (e) { console.warn('No separate soundtrack, using the video sound', e); }
    if (this.maskCanvas) this.masks = new Uint8Array(await this.record.cutout.masks.arrayBuffer());
    return this;
  }
  // Safari only allows sound later if this element was first played during the tap itself.
  unlock() {
    this.sound?.unlock();
    if (APPLE) { this.video.play().catch(() => {}); this.video.pause(); }
  }
  start() {
    const v = this.video;
    // Never seek here: Firefox freezes when a seek and a very slow speed meet at the start of playback.
    this.setRate(APPLE ? 1 : 0.5, true); this.stuck = 0; this.seen = -1;
    v.play().catch(e => { stats.refused = e.name; console.error('Clip could not start', e); });
    if (v.requestVideoFrameCallback) {
      const onFrame = (_, m) => { this.time = m.mediaTime; this.frameCb = v.requestVideoFrameCallback(onFrame); };
      this.frameCb = v.requestVideoFrameCallback(onFrame);
    }
  }
  // Browsers accept 0.0625–16. Firefox restarts playback on every change, so a new speed is only
  // applied when it differs noticeably, and at most three times a second.
  setRate(r, force) {
    r = Math.min(16, Math.max(0.1, r));
    const v = this.video, now = performance.now();
    if (!force && (now - (this.rateAt || 0) < RATE_EVERY || Math.abs(r / v.playbackRate - 1) < RATE_STEP)) return;
    // The engine note drops when slower than 1×, but keeps its natural pitch above it.
    if (v.preservesPitch !== r > 1) v.preservesPitch = r > 1;
    v.playbackRate = r; this.rateAt = now;
    if (!this.sound) return;
    const separate = r < QUIET_BELOW;
    v.muted = separate;
    if (!separate) this.sound.stop();
    else if (this.sound.source) this.sound.setRate(r);
    else this.sound.play(v.currentTime, r);
  }
  // Where the closing scene starts, or null when the clip has none.
  get endingAt() {
    const d = this.video.duration, s = this.record.ending;
    return s > 0 && isFinite(d) && d > 0 ? Math.max(0, d - s) : null;
  }
  // Play the closing scene once, at normal speed, then call back.
  playEnding(done) {
    const v = this.video, from = this.endingAt;
    const end = () => { if (this.closing === end) { this.closing = null; done(); } };
    this.closing = end; v.loop = false; v.onended = end;
    this.setRate(1, true); v.currentTime = from;
    if (v.paused) v.play().catch(e => { console.error('Ending could not start', e); end(); });
    this.endTimer = setTimeout(end, (v.duration - from) * 1000 + 5000); // never leave the portal open
  }
  stop() { clearTimeout(this.endTimer); this.closing = null; this.video.onended = null; this.video.loop = true; this.sound?.stop(); this.video.pause(); this.video.currentTime = 0; if (this.frameCb) this.video.cancelVideoFrameCallback(this.frameCb); }
  dispose() { this.stop(); this.sound?.ctx?.close(); this.video.remove(); URL.revokeObjectURL(this.video.src); this.video.removeAttribute('src'); this.video.load(); }
  // Safety net: if the picture stops advancing for over a second, start it again at normal speed.
  tick(dt) {
    const v = this.video;
    // Save the closing scene for the end of the test: loop just before it.
    if (!this.closing && this.endingAt > 0 && v.currentTime >= this.endingAt && !v.seeking) v.currentTime = 0;
    this.sound?.follow(v.currentTime);
    if (v.currentTime !== this.seen) { this.seen = v.currentTime; this.stuck = 0; return; }
    if ((this.stuck += dt) < 1.2) return;
    this.stuck = 0; stats.restarts++; v.pause(); this.setRate(1, true);
    v.play().catch(e => console.error('Clip could not resume', e));
  }
  draw(ctx, cx, cy, R, open) {
    const v = this.video;
    if (v.readyState < 2) return;
    if (this.record.prepared) { // already transparent, centred and steady
      const s = 2 * R * 1.16 * open;
      ctx.drawImage(picture(v), cx - s / 2, cy - s / 2, s, s);
      return;
    }
    const cut = this.record.cutout, vw = v.videoWidth, vh = v.videoHeight;
    const i = cut?.found ? Math.min(cut.count - 1, Math.max(0, Math.floor((this.frameCb ? this.time : v.currentTime) * cut.fps))) : -1;
    if (this.masks && this.record.useCutout && cut.hit[i]) {
      const b = cut.boxes[i], k = vw / cut.w;
      const scale = 2 * R * 1.04 * open / (Math.max(b.w, b.h * 1.15) * k);
      const S = Math.ceil(R * 2.6), L = this.layer;
      if (L.width !== S) L.width = L.height = S;
      const l = L.getContext('2d'), m = this.maskCanvas.getContext('2d'), n = cut.w * cut.h, px = this.maskImage.data;
      for (let p = 0, o = i * n; p < n; p++) px[p * 4 + 3] = this.masks[o + p];
      m.putImageData(this.maskImage, 0, 0);
      const x = S / 2 - (b.x + b.w / 2) * k * scale, y = S / 2 - (b.y + b.h / 2) * k * scale;
      l.globalCompositeOperation = 'copy';
      l.drawImage(picture(v), x, y, vw * scale, vh * scale);
      l.globalCompositeOperation = 'destination-in';
      l.imageSmoothingQuality = 'high';
      l.drawImage(this.maskCanvas, x, y, vw * scale, vh * scale);
      ctx.drawImage(L, cx - S / 2, cy - S / 2);
    } else {
      // No subject here (or cutout off): fill the portal with the plain picture.
      fillPortal(ctx, picture(v), vw, vh, cx, cy, R, open);
    }
  }
}

// Safari and every iPhone browser show transparent VP9 as opaque, so there the website uses an MP4 with scenery.
export const NO_ALPHA = __WEBSITE__ && APPLE;
export const BUNDLED = __BUNDLED_CLIP__;
// On iPhone and Safari the built-in clips use the smooth player, or the normal one if that fails.
async function smoothClip(name, ending) {
  if (!NO_ALPHA || !canPlaySmoothly()) return null;
  const clip = new SmoothClip(name, ending);
  try { return await clip.ready(); } catch (e) { stats.refused = `no smooth player: ${e.message}`; console.error('Smooth player not available', e); return null; }
}
// The clip shipped with the app: transparent, or the same tracked framing with its scenery.
export async function builtInClip(cutout) {
  if (!BUNDLED) return new Buggy();
  if (NO_ALPHA) cutout = false;
  const smooth = await smoothClip('full'); if (smooth) return smooth;
  const r = await fetch(new URL(NO_ALPHA ? 'full.mp4' : `clip/${cutout ? 'cutout' : 'full'}.webm`, document.baseURI));
  if (!r.ok) throw new Error(`Built-in clip missing (${r.status})`);
  return new VideoClip({ blob: await r.blob(), builtIn: true, prepared: cutout }).ready();
}

// Shipped for the upload half. Its last 1.9 seconds ("Poi spiego") close every completed test.
export async function builtInUpload() {
  const smooth = await smoothClip('upload', 1.9); if (smooth) return smooth;
  const r = await fetch(new URL(NO_ALPHA ? 'upload.mp4' : 'clip/upload.webm', document.baseURI));
  if (!r.ok) throw new Error(`Built-in upload clip missing (${r.status})`);
  return new VideoClip({ blob: await r.blob(), builtIn: true, ending: 1.9 }).ready();
}

const db = () => new Promise((res, rej) => {
  const q = indexedDB.open('mudflap', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('kv');
  q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
});
async function store(mode, fn) {
  const d = await db();
  try {
    return await new Promise((res, rej) => {
      const tx = d.transaction('kv', mode), q = fn(tx.objectStore('kv'));
      tx.oncomplete = () => res(q.result); tx.onerror = tx.onabort = () => rej(tx.error || q.error || new Error('Storage refused the change'));
    });
  } finally { d.close(); }
}
// Settings are stored apart from the video: Firefox can fail to write a stored video back again.
export async function loadClip() {
  const r = await store('readonly', s => s.get('clip'));
  return r && Object.assign(r, await store('readonly', s => s.get('settings')));
}
export async function saveClip(r) {
  const blob = new Blob([await r.blob.arrayBuffer()], { type: r.blob.type });
  return store('readwrite', s => { s.delete('settings'); return s.put({ ...r, blob }, 'clip'); });
}
export const saveSettings = ({ useCutout, ending, uploadOnly }) => store('readwrite', s => s.put({ useCutout, ending, uploadOnly }, 'settings'));
export const deleteClip = () => store('readwrite', s => { s.delete('settings'); return s.delete('clip'); });
