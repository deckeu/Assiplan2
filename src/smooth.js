// Player for the built-in clips on iPhone and Safari, whose own player stumbles at every speed change.
// It keeps its own clock, decodes the frames itself and shows the one that is due, so speed can change freely.
import { stats, fillPortal } from './clip.js';

export const canPlaySmoothly = () => 'VideoDecoder' in window && 'AudioWorkletNode' in window;
const file = name => new URL(name, document.baseURI);
const get = async name => { const r = await fetch(file(name)); if (!r.ok) throw new Error(`${name} missing (${r.status})`); return r; };
const AHEAD = 10; // frames decoded in advance

// One audio output for all clips.
let audio = null, users = 0, rest = 0;
async function openAudio() {
  if (!audio) {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    audio = { ctx, ready: ctx.audioWorklet.addModule(file('stretch.js')) };
  }
  await audio.ready;
  return audio.ctx;
}

export class SmoothClip {
  constructor(name, ending = 0) {
    this.name = name; this.record = { builtIn: true, ending };
    this.pos = 0; this.rate = 1; this.playing = false;
    this.frames = []; this.shown = null; this.next = 0; this.run = 0; this.seq = 0; this.order = new Map(); this.failures = 0; this.lastDue = 0;
  }
  async ready() {
    const [index, movie, sound, ctx] = await Promise.all([
      get(`${this.name}.json`).then(r => r.json()), get(`${this.name}.mp4`).then(r => r.arrayBuffer()),
      get(`${this.name}.m4a`).then(r => r.arrayBuffer()), openAudio()]);
    this.index = index; this.movie = movie; this.duration = index.frames.length / index.fps;
    this.config = { codec: index.codec, codedWidth: index.width, codedHeight: index.height, optimizeForLatency: true,
      description: Uint8Array.from(atob(index.config), c => c.charCodeAt(0)) };
    if (!(await VideoDecoder.isConfigSupported(this.config)).supported) throw new Error('This browser cannot decode the clip');
    const buffer = await ctx.decodeAudioData(sound);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice());
    this.ctx = ctx;
    this.node = new AudioWorkletNode(ctx, 'stretch', { numberOfInputs: 0, outputChannelCount: [2] });
    this.node.port.postMessage({ channels }, channels.map(c => c.buffer));
    this.node.connect(ctx.destination);
    this.openDecoder(); this.seekTo(0); this.feed(); // have the first frames ready
    return this;
  }
  // Must run inside the tap. "playback" keeps the sound on when the phone is set to silent, like a normal video.
  unlock() {
    clearTimeout(rest);
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* not available */ }
    this.ctx.resume().catch(() => {});
  }
  start() { users++; this.playing = true; this.pos = 0; this.rate = 0.5; this.age = 0; this.closing = null; }
  // The gauge starts at zero, so begin at half speed and let go over two seconds instead of standing still.
  setRate(r) { this.rate = Math.min(16, Math.max(0.1, 0.5 - this.age * 0.2, r)); }
  get endingAt() { return this.record.ending ? this.duration - this.record.ending : null; }
  playEnding(done) { this.closing = done; this.pos = this.endingAt; this.rate = 1; }
  tick(dt) {
    if (!this.playing) return;
    this.age += dt; this.pos += dt * this.rate;
    if (this.closing) {
      if (this.pos >= this.duration) { const done = this.closing; this.closing = null; this.pos = this.duration - 0.001; return done(); }
    } else { const end = this.endingAt ?? this.duration; if (this.pos >= end) this.pos %= end; }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    this.node.port.postMessage({ on: true, time: this.pos, rate: this.rate });
    this.feed();
  }
  stop() {
    if (!this.playing) return;
    this.playing = false; this.closing = null; users--; this.pos = 0;
    this.node.port.postMessage({ on: false });
    clearTimeout(rest);
    rest = setTimeout(() => { if (!users) audio.ctx.suspend().catch(() => {}); }, 1000);
    this.feed();
  }
  dispose() {
    this.stop(); this.gone = true; this.clear(); this.shown?.frame.close(); this.shown = null;
    this.node.disconnect(); if (this.decoder.state !== 'closed') this.decoder.close();
  }

  /* ---- frames ---- */
  openDecoder() {
    this.decoder = new VideoDecoder({
      output: frame => {
        const o = this.order.get(frame.timestamp); this.order.delete(frame.timestamp);
        if (this.gone || !o || o.run !== this.run) return frame.close(); // left over from before a jump
        this.frames.push({ i: o.i, frame });
      },
      error: e => {
        console.error('Clip decoder stopped', e); stats.restarts++;
        if (this.gone || ++this.failures > 5) return;
        this.openDecoder(); this.seekTo(this.due);
      }
    });
    this.decoder.configure(this.config);
  }
  clear() { for (const f of this.frames) f.frame.close(); this.frames = []; }
  get due() { return Math.min(this.index.frames.length - 1, Math.floor(this.pos * this.index.fps)); }
  seekTo(i) {
    while (i > 0 && !this.index.frames[i][2]) i--;
    this.run++; this.order.clear(); this.clear(); this.next = i;
  }
  feed() {
    if (this.decoder.state !== 'configured') return;
    const all = this.index.frames, due = this.due;
    // Going back (a new run, or the clip looping) or far ahead: decode afresh from there.
    if (due < this.lastDue || due > this.next + 2 * AHEAD) this.seekTo(due);
    this.lastDue = due;
    while (this.next < all.length && this.next <= due + AHEAD && this.decoder.decodeQueueSize < 2 * AHEAD) {
      const [at, size, key] = all[this.next], timestamp = this.seq++ * 1000;
      this.order.set(timestamp, { i: this.next++, run: this.run });
      this.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp, data: new Uint8Array(this.movie, at, size) }));
    }
  }
  draw(ctx, cx, cy, R, open) {
    while (this.frames.length && this.frames[0].i <= this.due) { this.shown?.frame.close(); this.shown = this.frames.shift(); }
    if (this.shown) fillPortal(ctx, this.shown.frame, this.index.width, this.index.height, cx, cy, R, open);
  }
  // For the ?debug view: the time of the frame really on screen.
  get video() {
    return { currentTime: this.shown ? this.shown.i / this.index.fps : 0, playbackRate: this.rate, readyState: `${this.frames.length} smooth, sound ${this.ctx.state}`, muted: false };
  }
}
