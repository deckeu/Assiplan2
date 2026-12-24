// Plays a sound at any speed without gaps: natural pitch above 1×, lower pitch below it (overlapping grains, WSOLA).
const HOP = 1024, SEARCH = 400;
const FADE = Float32Array.from({ length: HOP }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / HOP));
class Stretch extends AudioWorkletProcessor {
  constructor() {
    super();
    this.channels = null; this.on = false; this.rate = 1; this.target = 0; this.quiet = 0;
    this.at = 0; this.i = HOP; this.prev = this.cur = null;
    this.port.onmessage = ({ data: m }) => {
      if (m.channels) this.channels = m.channels;
      else { this.on = m.on; if (m.on) { this.rate = m.rate; this.target = m.time * sampleRate; this.quiet = 0; } }
    };
  }
  read(c, p) {
    const i = Math.floor(p);
    return i < 0 || i + 1 >= c.length ? 0 : c[i] + (c[i + 1] - c[i]) * (p - i);
  }
  // The shift around `p` that best continues the wave already playing from `from`.
  bestShift(p, from) {
    const c = this.channels[0], a = Math.round(from), b = Math.round(p);
    if (a < 0 || b < SEARCH || a + HOP >= c.length || b + SEARCH + HOP >= c.length) return 0;
    const score = (d, step) => { let xy = 0, yy = 1e-6; for (let k = 0; k < HOP; k += step) { const y = c[b + d + k]; xy += c[a + k] * y; yy += y * y; } return xy / Math.sqrt(yy); };
    let best = 0, top = -Infinity;
    for (let d = -SEARCH; d <= SEARCH; d += 4) { const s = score(d, 4); if (s > top) { top = s; best = d; } }
    const mid = best; top = -Infinity;
    for (let d = Math.max(-SEARCH, mid - 3); d <= Math.min(SEARCH, mid + 3); d++) { const s = score(d, 2); if (s > top) { top = s; best = d; } }
    return best;
  }
  nextGrain() {
    this.i = 0; this.prev = this.cur;
    if (!this.on || !this.channels || this.quiet > sampleRate) { this.cur = null; return; } // also silent when the page stops talking
    const old = this.prev, natural = old ? old.p + HOP * old.q : 0;
    if (old) this.at += HOP * old.rate;
    const off = this.target - this.at;
    let p, rate = this.rate;
    if (!old || Math.abs(off) > 0.25 * sampleRate) p = this.at = this.target; // start, loop or jump
    else {
      rate *= 1 + Math.max(-0.03, Math.min(0.03, off / sampleRate)); // glide back towards the picture
      if (old.rate <= 1 && Math.abs(natural - this.at) <= SEARCH + 1) p = this.at = natural; // seamless
      else p = this.at + this.bestShift(this.at, natural);
    }
    this.cur = { p, rate, q: Math.min(1, rate) };
  }
  process(_, [out]) {
    const n = out[0].length;
    if (this.i >= HOP) this.nextGrain();
    const { prev, cur, i } = this;
    for (let o = 0; o < out.length; o++) {
      if (!this.channels) break;
      const c = this.channels[Math.min(o, this.channels.length - 1)];
      for (let k = 0; k < n; k++) {
        const w = FADE[i + k];
        out[o][k] = (prev ? this.read(c, prev.p + (HOP + i + k) * prev.q) * (1 - w) : 0) + (cur ? this.read(c, cur.p + (i + k) * cur.q) * w : 0);
      }
    }
    this.i += n; this.quiet += n; this.target += n * this.rate;
    return true;
  }
}
registerProcessor('stretch', Stretch);
