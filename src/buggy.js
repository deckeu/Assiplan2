// Fallback built-in clip: an original beach buggy drawn in code, with a synthesised engine.
export class Buggy {
  record = { builtIn: true };
  #t = 0; #wheel = 0; #rate = 0; #audio = null;
  unlock() {}
  start() {
    const ac = new AudioContext(), out = ac.createGain(), lp = ac.createBiquadFilter();
    lp.type = 'lowpass'; out.gain.value = 0; out.gain.linearRampToValueAtTime(0.16, ac.currentTime + 0.3);
    const osc = [[1, 'sawtooth'], [0.5, 'square'], [1.51, 'triangle']].map(([k, type]) => {
      const o = ac.createOscillator(); o.type = type; o.connect(lp); o.start(); return { o, k };
    });
    lp.connect(out).connect(ac.destination);
    this.#audio = { ac, osc, lp };
    this.setRate(0.1);
  }
  setRate(r) {
    this.#rate = r;
    if (!this.#audio) return;
    const { ac, osc, lp } = this.#audio, hz = 38 + 62 * Math.pow(Math.min(r, 1), 0.6);
    for (const { o, k } of osc) o.frequency.setTargetAtTime(hz * k, ac.currentTime, 0.08);
    lp.frequency.setTargetAtTime(280 + hz * 5, ac.currentTime, 0.08);
  }
  stop() { this.#audio?.ac.close(); this.#audio = null; }
  dispose() { this.stop(); }
  tick(dt) { this.#t += dt * Math.min(this.#rate, 6); this.#wheel += dt * this.#rate * 9; }
  draw(ctx, cx, cy, R, open) {
    const t = this.#t, u = R / 100 * open, bounce = Math.sin(t * 13) * 2 + Math.sin(t * 7.3) * 2;
    ctx.save(); ctx.translate(cx, cy + 12 * u); ctx.scale(u, u);
    for (let i = 0; i < 7; i++) { // dust
      const p = (t * 1.4 + i / 7) % 1;
      ctx.globalAlpha = (1 - p) * 0.4; ctx.fillStyle = '#d9c08c';
      ctx.beginPath(); ctx.arc(-70 - p * 45, 38 - p * 26 + (i % 3) * 5, 5 + p * 13, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.save(); ctx.translate(0, bounce); ctx.rotate(Math.sin(t * 5) * 0.03 - 0.03);
    ctx.lineJoin = ctx.lineCap = 'round';
    // driver
    ctx.strokeStyle = '#2f7a5b'; ctx.lineWidth = 17; line(ctx, [[-22, 6], [-16, -20]]);
    ctx.lineWidth = 7; line(ctx, [[-14, -18], [0, -6], [14, -11]]);
    ctx.fillStyle = '#f4ead2'; ctx.beginPath(); ctx.arc(-13, -39, 13, 0, 7); ctx.fill();
    ctx.fillStyle = '#241c15'; ctx.beginPath(); ctx.roundRect(-9, -44, 13, 9, 4); ctx.fill();
    ctx.strokeStyle = '#c8420f'; ctx.lineWidth = 5; // scarf
    ctx.beginPath(); ctx.moveTo(-20, -26); ctx.quadraticCurveTo(-38, -34 + Math.sin(t * 17) * 6, -56, -27 + Math.sin(t * 15) * 8); ctx.stroke();
    // roll cage, steering wheel, tub
    ctx.strokeStyle = '#b9a888'; ctx.lineWidth = 5; line(ctx, [[-46, 4], [-36, -60], [10, -60], [34, -4]]);
    ctx.lineWidth = 4; line(ctx, [[11, -19], [18, -4]]);
    ctx.fillStyle = '#f0b429'; ctx.beginPath();
    ctx.moveTo(-82, 2); ctx.quadraticCurveTo(-50, -6, -36, 4); ctx.lineTo(22, 4);
    ctx.quadraticCurveTo(58, -12, 88, 12); ctx.lineTo(80, 27); ctx.lineTo(-74, 27); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c8420f'; ctx.fillRect(-72, 15, 148, 5);
    ctx.fillStyle = '#fff6d8'; ctx.beginPath(); ctx.arc(79, 8, 6, 0, 7); ctx.fill();
    ctx.restore();
    for (const x of [-52, 54]) {
      ctx.save(); ctx.translate(x, 32 + Math.sin(t * 13 + x) * 1.5); ctx.rotate(this.#wheel);
      ctx.fillStyle = '#17110d'; ctx.beginPath(); ctx.arc(0, 0, 23, 0, 7); ctx.fill();
      ctx.strokeStyle = '#5b4a3a'; ctx.lineWidth = 4; ctx.setLineDash([5, 7]); ctx.beginPath(); ctx.arc(0, 0, 21, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#e8dcc0'; ctx.beginPath(); ctx.arc(0, 0, 11, 0, 7); ctx.fill();
      ctx.strokeStyle = '#241c15'; ctx.lineWidth = 3; line(ctx, [[-10, 0], [10, 0]]); line(ctx, [[0, -10], [0, 10]]);
      ctx.restore();
    }
    ctx.restore();
  }
}
function line(ctx, pts) { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.stroke(); }
