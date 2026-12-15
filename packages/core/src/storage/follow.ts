/**
 * R35c "Lacak objek" (owner 16 Nov; KONTRAK-ENGINE §18.7 jalur-posisi/1). Browser-safe maths:
 *  - the box the team draws on the preview (canvas fractions) → the SOURCE box the engine tracks;
 *  - the tracked path → keyframes that make a text clip follow the object, or → a short series of
 *    blur areas (source fractions + source ms) that follow it.
 * Same placement rule as the preview/render (framing.placeOnCanvas: crop, then contain or cover).
 */
export type Box = { x: number; y: number; w: number; h: number };
export type PathPoint = { t: number; x: number; y: number; w: number; h: number };
type Geo = { src: { w: number; h: number }; canvas: { w: number; h: number }; crop?: Box | undefined; cover: boolean };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function frame(g: Geo) {
  const c = g.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const cw = g.src.w * c.w;
  const ch = g.src.h * c.h;
  const k = g.cover ? Math.max(g.canvas.w / cw, g.canvas.h / ch) : Math.min(g.canvas.w / cw, g.canvas.h / ch);
  return { c, k, ox: (g.canvas.w - cw * k) / 2, oy: (g.canvas.h - ch * k) / 2 };
}

/** A box drawn on the preview (canvas fractions) → the same area in the source frame (fractions). */
export function canvasBoxToSource(b: Box, g: Geo): Box {
  const { c, k, ox, oy } = frame(g);
  const sx = (px: number) => clamp01((((px * g.canvas.w - ox) / k) + c.x * g.src.w) / g.src.w);
  const sy = (py: number) => clamp01((((py * g.canvas.h - oy) / k) + c.y * g.src.h) / g.src.h);
  const x0 = sx(b.x);
  const y0 = sy(b.y);
  const x1 = sx(b.x + b.w);
  const y1 = sy(b.y + b.h);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** A source point (fractions) → canvas fractions. */
export function sourcePointToCanvas(p: { x: number; y: number }, g: Geo): { x: number; y: number } {
  const { c, k, ox, oy } = frame(g);
  return { x: (ox + (p.x - c.x) * g.src.w * k) / g.canvas.w, y: (oy + (p.y - c.y) * g.src.h * k) / g.canvas.h };
}

/** The longest path of a jalur-posisi/1 result (points sorted by time). */
export function longestPath(data: unknown): PathPoint[] {
  const jalur = ((data as { jalur?: unknown })?.jalur ?? []) as { titik?: unknown }[];
  let best: PathPoint[] = [];
  for (const j of Array.isArray(jalur) ? jalur : []) {
    const pts = (Array.isArray(j?.titik) ? (j.titik as Record<string, unknown>[]) : [])
      .filter((p) => [p.t, p.x, p.y, p.w, p.h].every((v) => typeof v === 'number' && Number.isFinite(v)))
      .map((p) => ({ t: p.t as number, x: clamp01(p.x as number), y: clamp01(p.y as number), w: clamp01(p.w as number), h: clamp01(p.h as number) }))
      .sort((a, b) => a.t - b.t);
    if (pts.length > best.length) best = pts;
  }
  return best;
}

/** Des 2026: smoothing window of a tracked path (Gaussian σ, seconds) and keyframe budget. */
export const FOLLOW_SMOOTH_S = 0.15;
export const FOLLOW_MAX_KF = 20;
/** Largest distance (canvas fraction) a simplified path may stray from the smoothed one at first. */
export const FOLLOW_TOLERANCE = 0.004;

type Pt = { at: number; x: number; y: number };

/**
 * Des 2026 (keluhan owner "tracking masih patah-patah"): zero-lag low-pass of a tracked path — a
 * local straight-line fit around every point with Gaussian weights over time (works for uneven
 * sampling). A steady motion comes out exactly as it went in, also at the ends (no pull toward the
 * middle, no lag); only the tracker's jitter is removed.
 */
export function smoothPath(pts: readonly Pt[], sigmaMs = FOLLOW_SMOOTH_S * 1000): Pt[] {
  if (pts.length < 3 || sigmaMs <= 0) return pts.map((p) => ({ ...p }));
  const reach = 3 * sigmaMs;
  return pts.map((p) => {
    let w = 0;
    let wt = 0;
    let wtt = 0;
    let wx = 0;
    let wtx = 0;
    let wy = 0;
    let wty = 0;
    for (const q of pts) {
      const d = q.at - p.at;
      if (d < -reach || d > reach) continue;
      const g = Math.exp((-0.5 * d * d) / (sigmaMs * sigmaMs));
      w += g;
      wt += g * d;
      wtt += g * d * d;
      wx += g * q.x;
      wtx += g * d * q.x;
      wy += g * q.y;
      wty += g * d * q.y;
    }
    // Weighted least squares v ≈ a + b·d; the value at d = 0 is a. Flat average when the fit is degenerate.
    const det = w * wtt - wt * wt;
    if (Math.abs(det) < 1e-12 * Math.max(1, w * wtt)) return { at: p.at, x: wx / w, y: wy / w };
    return { at: p.at, x: (wtt * wx - wt * wtx) / det, y: (wtt * wy - wt * wty) / det };
  });
}

/** Ramer–Douglas–Peucker on a timed path: distance = how far a point is from the straight line AT ITS TIME. */
function rdp(pts: readonly Pt[], tol: number): number[] {
  const keep = new Set<number>([0, pts.length - 1]);
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let far = tol;
    for (let i = a + 1; i < b; i++) {
      const u = (pts[i]!.at - pts[a]!.at) / Math.max(1e-9, pts[b]!.at - pts[a]!.at);
      const d = Math.hypot(pts[i]!.x - (pts[a]!.x + (pts[b]!.x - pts[a]!.x) * u), pts[i]!.y - (pts[a]!.y + (pts[b]!.y - pts[a]!.y) * u));
      if (d > far) {
        far = d;
        worst = i;
      }
    }
    if (worst > 0) {
      keep.add(worst);
      stack.push([a, worst], [worst, b]);
    }
  }
  return [...keep].sort((p, q) => p - q);
}

/** Indices of at most `max` points that follow the path closely (tolerance loosened until they fit). */
export function simplifyPath(pts: readonly Pt[], max = FOLLOW_MAX_KF, tol = FOLLOW_TOLERANCE): number[] {
  if (pts.length <= max) return pts.map((_, i) => i);
  let t = tol;
  for (let n = 0; n < 40; n++, t *= 1.4) {
    const idx = rdp(pts, t);
    if (idx.length <= max) return idx;
  }
  const step = (pts.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => Math.round(i * step));
}

/**
 * Keyframes (x, y = canvas-fraction offsets from the text's own position) so a text clip follows the
 * object's centre. Source time t (s) → timeline = video.start_ms + t·1000 − video.in_ms.
 * Des 2026: the raw tracker centres are smoothed (`smoothPath`, no lag), at most `FOLLOW_MAX_KF`
 * keyframes are picked where the path bends (`simplifyPath`, not every N-th raw sample), and they
 * are joined with the `kurva` ease (speed carries through each keyframe). Still plain keyframes:
 * the team can move / delete / re-ease any of them by hand.
 */
export function followTextKeyframes(pts: readonly PathPoint[], o: { video: { start_ms: number; in_ms?: number }; text: { start_ms: number; end_ms: number }; base: { x: number; y: number }; geo: Geo }) {
  const len = o.text.end_ms - o.text.start_ms;
  const raw: Pt[] = pts
    .map((p) => {
      const c = sourcePointToCanvas({ x: p.x + p.w / 2, y: p.y + p.h / 2 }, o.geo);
      return { at: o.video.start_ms + p.t * 1000 - (o.video.in_ms ?? 0) - o.text.start_ms, x: c.x - o.base.x, y: c.y - o.base.y };
    })
    .filter((k, i, a) => i === 0 || k.at > a[i - 1]!.at);
  // Smooth over the whole path first (points just outside the text still steady its edges).
  const smooth = smoothPath(raw).filter((k) => Math.round(k.at) >= 0 && Math.round(k.at) <= len);
  const r3 = (v: number) => Math.max(-1, Math.min(1, Math.round(v * 1000) / 1000));
  const kfs = simplifyPath(smooth)
    .map((i) => smooth[i]!)
    .map((k) => ({ at_ms: Math.round(k.at), x: r3(k.x), y: r3(k.y), scale: 1, opacity: 1, ease: 'kurva' as const }))
    .filter((k, i, a) => i === 0 || k.at_ms > a[i - 1]!.at_ms);
  return kfs;
}

/** Blur areas that follow the path: the time is cut into `n` windows, each one box (+ padding). */
export function followBlurRegions(pts: readonly PathPoint[], n: number, radius = 20, pad = 0.03) {
  if (!pts.length || n < 1) return [];
  const t0 = pts[0]!.t;
  const t1 = pts[pts.length - 1]!.t;
  const span = Math.max(0.001, t1 - t0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = t0 + (span * i) / n;
    const b = i === n - 1 ? t1 + 0.05 : t0 + (span * (i + 1)) / n;
    let win = pts.filter((p) => p.t >= a && p.t <= b);
    // A window between two path points: cover it from the neighbours (no gap in the blur).
    if (!win.length) win = [pts.filter((p) => p.t < a).at(-1), pts.find((p) => p.t > b)].filter((p): p is PathPoint => !!p);
    if (!win.length) continue;
    const x0 = clamp01(Math.min(...win.map((p) => p.x)) - pad);
    const y0 = clamp01(Math.min(...win.map((p) => p.y)) - pad);
    const x1 = clamp01(Math.max(...win.map((p) => p.x + p.w)) + pad);
    const y1 = clamp01(Math.max(...win.map((p) => p.y + p.h)) + pad);
    out.push({ x: Math.round(x0 * 1000) / 1000, y: Math.round(y0 * 1000) / 1000, w: Math.round((x1 - x0) * 1000) / 1000, h: Math.round((y1 - y0) * 1000) / 1000, dari_ms: Math.round(a * 1000), sampai_ms: Math.round(b * 1000), radius });
  }
  return out;
}
