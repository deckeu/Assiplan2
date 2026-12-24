import { picture } from './picture.js';
// Finds the vehicle and its driver in every sampled frame of a clip, on the device.
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
const SUBJECTS = new Set(['car', 'person', 'bus', 'motorbike', 'motorcycle', 'bicycle', 'train']);
const MODEL = 257, LONG = 192, FPS = 12, MAX_FRAMES = 1800;

let loading;
const load = () => loading ??= (async () => {
  const files = await FilesetResolver.forVisionTasks(new URL('wasm', document.baseURI).href);
  const seg = await ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: new URL('models/deeplab_v3.tflite', document.baseURI).href, delegate: 'CPU' },
    runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true
  });
  // VOC class order is the fallback when the model carries no labels.
  const names = seg.getLabels();
  const wanted = names.length ? names.flatMap((n, i) => SUBJECTS.has(n.toLowerCase()) ? [i] : []) : [2, 6, 7, 14, 15, 19];
  return { seg, wanted };
})().catch(e => { loading = null; throw e; });

export function seek(video, t) {
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('This video could not be read')), 10000);
    video.addEventListener('seeked', () => { clearTimeout(timer); res(); }, { once: true });
    video.currentTime = t;
  });
}

export async function makeCutout(video, onProgress, isCancelled) {
  const { seg, wanted } = await load();
  const vw = video.videoWidth, vh = video.videoHeight, k = LONG / Math.max(vw, vh);
  const w = Math.round(vw * k), h = Math.round(vh * k);
  const fps = Math.min(FPS, MAX_FRAMES / video.duration), count = Math.max(1, Math.floor(video.duration * fps));
  const masks = new Uint8Array(w * h * count), boxes = Array(count).fill(null);
  const input = new OffscreenCanvas(MODEL, MODEL), ictx = input.getContext('2d', { willReadFrequently: true });

  // Runs the model on one region (in mask pixels) and writes subject confidence into `out`.
  const run = (reg, out) => {
    ictx.drawImage(picture(video), reg.x / k, reg.y / k, reg.w / k, reg.h / k, 0, 0, MODEL, MODEL);
    const r = seg.segment(input);
    const layers = wanted.map(i => r.confidenceMasks[i].getAsFloat32Array());
    const mw = r.confidenceMasks[0].width, mh = r.confidenceMasks[0].height;
    out.fill(0);
    for (let y = Math.max(0, Math.floor(reg.y)); y < Math.min(h, reg.y + reg.h); y++)
      for (let x = Math.max(0, Math.floor(reg.x)); x < Math.min(w, reg.x + reg.w); x++) {
        const mx = Math.min(mw - 1, (x - reg.x) / reg.w * mw | 0), my = Math.min(mh - 1, (y - reg.y) / reg.h * mh | 0);
        let c = 0; for (const l of layers) c += l[my * mw + mx];
        const e = Math.min(1, Math.max(0, (c - 0.3) / 0.4));
        out[y * w + x] = 255 * e * e * (3 - 2 * e);
      }
    r.close();
    return keepMain(out, w, h);
  };

  const full = { x: 0, y: 0, w, h };
  let last = null;
  for (let i = 0; i < count; i++) {
    if (isCancelled()) return null;
    await seek(video, Math.min(video.duration - 0.01, (i + 0.5) / fps));
    const out = masks.subarray(i * w * h, (i + 1) * w * h);
    // Looking closely around the last position gives a small vehicle far more detail.
    let box = last && run(around(last, w, h), out);
    if (!box && (box = run(full, out)) && box.w * box.h < w * h * 0.35) {
      const coarse = out.slice(), fine = run(around(box, w, h), out);
      if (fine) box = fine; else out.set(coarse);
    }
    boxes[i] = last = box;
    if (box) feather(out, w, h);
    onProgress((i + 1) / count);
  }
  const found = boxes.filter(Boolean).length;
  return { fps, w, h, count, found, masks: new Blob([masks]), boxes: found ? smooth(boxes, fps) : [], hit: boxes.map(Boolean) };
}

// Fades the picture border so a vehicle leaving the frame has no hard edge.
function feather(m, w, h) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.min(x, y, w - 1 - x, h - 1 - y);
    if (d < 6) m[y * w + x] *= d / 6;
  }
}

function around(b, w, h) {
  const s = Math.max(48, Math.max(b.w, b.h) * 1.6);
  const rw = Math.min(w, s), rh = Math.min(h, s);
  return { x: Math.min(w - rw, Math.max(0, b.x + b.w / 2 - rw / 2)), y: Math.min(h - rh, Math.max(0, b.y + b.h / 2 - rh / 2)), w: rw, h: rh };
}

// Drops specks and background traffic: keeps the largest blob and whatever touches its surroundings.
function keepMain(m, w, h) {
  const id = new Int32Array(w * h), blobs = [null], stack = [];
  for (let s = 0; s < m.length; s++) {
    if (m[s] < 100 || id[s]) continue;
    const n = blobs.length, b = { a: 0, x0: w, y0: h, x1: 0, y1: 0 };
    id[s] = n; stack.push(s);
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = p / w | 0;
      b.a++; b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
      for (const [q, ok] of [[p - 1, x > 0], [p + 1, x < w - 1], [p - w, y > 0], [p + w, y < h - 1]])
        if (ok && !id[q] && m[q] >= 100) { id[q] = n; stack.push(q); }
    }
    blobs.push(b);
  }
  const big = blobs.slice(1).reduce((a, b) => !a || b.a > a.a ? b : a, null);
  if (!big || big.a < 40) { m.fill(0); return null; }
  const pad = Math.max(big.x1 - big.x0, big.y1 - big.y0) * 0.15;
  const keep = blobs.map(b => b && (b === big || b.a > big.a * 0.04 && b.x0 < big.x1 + pad && b.x1 > big.x0 - pad && b.y0 < big.y1 + pad && b.y1 > big.y0 - pad));
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  blobs.forEach((b, i) => { if (keep[i]) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); } });
  // Soft edge pixels stay only next to a kept blob.
  const src = m.slice();
  for (let p = 0; p < m.length; p++) {
    if (!src[p] || keep[id[p]]) continue;
    const x = p % w;
    const near = (x > 0 && keep[id[p - 1]]) || (x < w - 1 && keep[id[p + 1]]) || keep[id[p - w]] || keep[id[p + w]];
    if (id[p] || !near) m[p] = 0;
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Steady camera: fill gaps from neighbours, then average over about 0.8 s.
function smooth(boxes, fps) {
  const n = boxes.length, filled = Array(n);
  let prev = -1;
  for (let i = 0; i < n; i++) if (boxes[i]) {
    for (let j = prev + 1; j < i; j++) {
      const a = boxes[prev] || boxes[i], t = prev < 0 ? 1 : (j - prev) / (i - prev), z = boxes[i];
      filled[j] = { x: a.x + (z.x - a.x) * t, y: a.y + (z.y - a.y) * t, w: a.w + (z.w - a.w) * t, h: a.h + (z.h - a.h) * t };
    }
    filled[i] = boxes[i]; prev = i;
  }
  for (let j = prev + 1; j < n; j++) filled[j] = boxes[prev];
  const rad = Math.max(1, Math.round(fps * 0.4));
  return filled.map((_, i) => {
    const s = { x: 0, y: 0, w: 0, h: 0 }; let c = 0;
    for (let j = Math.max(0, i - rad); j <= Math.min(n - 1, i + rad); j++, c++) for (const key in s) s[key] += filled[j][key];
    for (const key in s) s[key] /= c;
    return s;
  });
}
