import { Buggy } from './buggy.js';
// Plays the user's own video file, optionally cut out with precomputed masks.
export class VideoClip {
  constructor(record) {
    this.record = record;
    this.video = Object.assign(document.createElement('video'), { src: URL.createObjectURL(record.blob), loop: true, playsInline: true, preload: 'auto' });
    // Let the engine note rise and fall with speed instead of being pitch-corrected.
    this.video.preservesPitch = false;
    this.time = 0;
    const cut = record.cutout;
    if (cut?.found) {
      this.maskCanvas = new OffscreenCanvas(cut.w, cut.h);
      this.maskImage = new ImageData(cut.w, cut.h);
      this.layer = new OffscreenCanvas(8, 8);
    }
  }
  async ready() {
    if (this.maskCanvas) this.masks = new Uint8Array(await this.record.cutout.masks.arrayBuffer());
    return this;
  }
  // Safari only allows sound later if this element was first played during the tap itself.
  unlock() { this.video.play().catch(() => {}); this.video.pause(); }
  start() {
    const v = this.video;
    v.currentTime = 0; this.setRate(0.1);
    v.play().catch(e => console.error('Clip could not start', e));
    if (v.requestVideoFrameCallback) {
      const onFrame = (_, m) => { this.time = m.mediaTime; this.frameCb = v.requestVideoFrameCallback(onFrame); };
      this.frameCb = v.requestVideoFrameCallback(onFrame);
    }
  }
  // Browsers accept 0.0625–16.
  setRate(r) { this.video.playbackRate = Math.min(16, Math.max(0.1, r)); }
  stop() { this.video.pause(); if (this.frameCb) this.video.cancelVideoFrameCallback(this.frameCb); }
  dispose() { this.stop(); URL.revokeObjectURL(this.video.src); this.video.removeAttribute('src'); this.video.load(); }
  tick() {}
  draw(ctx, cx, cy, R, open) {
    const v = this.video;
    if (v.readyState < 2) return;
    if (this.record.prepared) { // already transparent, centred and steady
      const s = 2 * R * 1.16 * open;
      ctx.drawImage(v, cx - s / 2, cy - s / 2, s, s);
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
      l.drawImage(v, x, y, vw * scale, vh * scale);
      l.globalCompositeOperation = 'destination-in';
      l.imageSmoothingQuality = 'high';
      l.drawImage(this.maskCanvas, x, y, vw * scale, vh * scale);
      ctx.drawImage(L, cx - S / 2, cy - S / 2);
    } else {
      // No subject here (or cutout off): fill the portal with the plain picture.
      const r = R * open, s = 2 * R / Math.min(vw, vh);
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.clip();
      ctx.drawImage(v, cx - vw * s / 2, cy - vh * s / 2, vw * s, vh * s);
      ctx.restore();
    }
  }
}

// Safari and every iPhone browser show transparent VP9 as opaque, so there the website uses an MP4 with scenery.
export const NO_ALPHA = __WEBSITE__ && navigator.vendor.startsWith('Apple');
export const BUNDLED = __BUNDLED_CLIP__;
// The clip shipped with the app: transparent, or the same tracked framing with its scenery.
export async function builtInClip(cutout) {
  if (!BUNDLED) return new Buggy();
  if (NO_ALPHA) cutout = false;
  const r = await fetch(new URL(NO_ALPHA ? 'full.mp4' : `clip/${cutout ? 'cutout' : 'full'}.webm`, document.baseURI));
  if (!r.ok) throw new Error(`Built-in clip missing (${r.status})`);
  return new VideoClip({ blob: await r.blob(), builtIn: true, prepared: cutout });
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
      tx.oncomplete = () => res(q.result); tx.onerror = tx.onabort = () => rej(tx.error);
    });
  } finally { d.close(); }
}
export const loadClip = () => store('readonly', s => s.get('clip'));
export const saveClip = r => store('readwrite', s => s.put(r, 'clip'));
export const deleteClip = () => store('readwrite', s => s.delete('clip'));
