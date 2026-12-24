// The ring, its road-sign markers and the portal behind the clip.
const STOPS = [0, 5, 10, 30, 50, 100, 250, 500, 1000];
const A0 = Math.PI * 0.78, SWEEP = Math.PI * 1.44;
export const COLORS = { down: '#c8420f', up: '#1f4fa3', ping: '#6a5a45' };

export function speedToFraction(v) {
  if (v >= 1000) return 1;
  const i = Math.max(0, STOPS.findLastIndex(s => v >= s));
  return (i + (v - STOPS[i]) / (STOPS[i + 1] - STOPS[i])) / (STOPS.length - 1);
}

export function drawGauge(ctx, W, H, s) {
  // s: { mbps, phase, open 0..1, spin, drawClip }
  const cx = W / 2, cy = H / 2 + H * 0.03;
  const R = Math.min(W, H) * 0.44, inner = R * 0.76;
  const color = COLORS[s.phase] || COLORS.down;
  ctx.clearRect(0, 0, W, H);
  ctx.lineCap = 'butt';

  // Portal: a dark opening whose tunnel rings stream outward with speed.
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, inner, 0, 7); ctx.fillStyle = '#d6c69e'; ctx.fill();
  const r = inner * s.open;
  if (r > 1) {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, '#574636'); g.addColorStop(1, '#1d1611');
    ctx.fillStyle = g; ctx.fill(); ctx.clip();
    ctx.strokeStyle = color;
    for (let i = 0; i < 26; i++) {
      const p = (i * 0.618 + s.spin) % 1, a = i * 2.399, d = p * p * r * 1.1;
      ctx.globalAlpha = p * 0.55; ctx.lineWidth = 1 + p * R * 0.012;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
      ctx.lineTo(cx + Math.cos(a) * d * 1.22, cy + Math.sin(a) * d * 1.22);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Track and filled arc.
  const w = R * 0.085, mid = inner + w * 0.75, f = speedToFraction(s.mbps);
  ctx.lineWidth = w;
  ctx.strokeStyle = '#cdbb90'; ctx.beginPath(); ctx.arc(cx, cy, mid, A0, A0 + SWEEP); ctx.stroke();
  if (f > 0.001) { ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(cx, cy, mid, A0, A0 + SWEEP * f); ctx.stroke(); }
  ctx.fillStyle = '#241c15'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.max(13, R * 0.085)}px "Barlow Condensed"`;
  STOPS.forEach((v, i) => {
    const a = A0 + SWEEP * i / (STOPS.length - 1);
    ctx.fillText(v, cx + Math.cos(a) * R * 1.03, cy + Math.sin(a) * R * 1.03);
  });

  // The clip sits over the ring's inner edge, so a cut-out vehicle can poke out of the portal.
  if (s.open > 0.02 && s.drawClip) s.drawClip(ctx, cx, cy, inner, s.open);

  // Marker rides on the track, clear of the clip.
  const a = A0 + SWEEP * f;
  ctx.save(); ctx.translate(cx + Math.cos(a) * mid, cy + Math.sin(a) * mid); ctx.rotate(a);
  ctx.fillStyle = '#241c15'; ctx.fillRect(-w * 0.85, -w * 0.17, w * 1.7, w * 0.34);
  ctx.restore();
}
