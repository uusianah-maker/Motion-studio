import { describe, expect, it } from 'vitest';
import { CAPTION_POS, DEFAULT_STYLES, effectiveStyle } from '../src/storage/textStyle.js';
import { TEXT_PRESETS } from '../src/storage/textPresets.js';
import { ZOOM_Y_BAWAAN, ZT_PEAK, throughShape, validateEffect, zoomAt, zoomExpr } from '../src/storage/effects.js';
import { type Keyframe, KF_EASES, easeExpr, easeOf, keyframeAt, kfExpr, kurvaSlope, sliceKeyframes, supersampleOf, validateKeyframes } from '../src/storage/keyframes.js';
import { followTextKeyframes, simplifyPath, smoothPath } from '../src/storage/follow.js';
import { JOIN_FADE_MS, MIN_TRANSITION_HALF, sourceContinues, sourceHandleMs, transitionHalf } from '../src/storage/clipLook.js';
import { DEFAULT_RENDER, buildRenderPlan, transitionHalves, visualSegments } from '../src/storage/render.js';
import type { Timeline } from '../src/storage/project.js';
import * as core from '../src/index.js';

/**
 * Des 2026 (keluhan owner): posisi caption bawaan 47 % / 75 %; zoom & tracking halus; sambungan
 * antar klip halus (anti-klik di setiap potongan, transisi tanpa frame beku).
 */

/** Evaluate the FFmpeg expression subset we emit (if/lt/clip/pow/cos/PI/min) in JS. */
function ff(expr: string, t: number): number {
  const js = expr
    .replace(/\bPI\b/g, 'Math.PI')
    .replace(/\bcos\(/g, 'Math.cos(')
    .replace(/\bpow\(/g, 'Math.pow(')
    .replace(/\bmin\(/g, 'Math.min(')
    .replace(/\bclip\(/g, '__clip(')
    .replace(/\bif\(/g, '__if(')
    .replace(/\blt\(/g, '__lt(');
  return new Function('t', '__clip', '__if', '__lt', `return ${js};`)(t, (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), (c: number, a: number, b: number) => (c ? a : b), (a: number, b: number) => (a < b ? 1 : 0)) as number;
}

const V = { media_id: 'm_1', version_id: 'v_1' };
const V2 = { media_id: 'm_2', version_id: 'v_2' };
const probe = { duration_ms: 8000, width: 640, height: 360, video_codec: 'h264', audio_codec: 'aac' };
const inputs = new Map([
  ['v_1', { path: 'C:/a.mp4', probe }],
  ['v_2', { path: 'C:/b.mp4', probe }],
]);

describe('Des 2026: posisi caption bawaan (owner: x 47 %, y 75 %)', () => {
  it('one shared constant: subtitle default, Subtitle preset, exported from the core API', () => {
    expect(CAPTION_POS).toEqual({ x: 0.47, y: 0.75 });
    expect([DEFAULT_STYLES.subtitle.x, DEFAULT_STYLES.subtitle.y]).toEqual([0.47, 0.75]);
    const preset = TEXT_PRESETS.find((p) => p.id === 'subtitle')!;
    expect([preset.style.x, preset.style.y]).toEqual([0.47, 0.75]);
    expect(core.CAPTION_POS).toBe(CAPTION_POS);
    // The hook / title text default is not a caption: unchanged.
    expect([DEFAULT_STYLES.text.x, DEFAULT_STYLES.text.y]).toEqual([0.5, 0.2]);
    // A clip's own position still wins.
    expect(effectiveStyle('subtitle', { x: 0.5, y: 0.78 })).toMatchObject({ x: 0.5, y: 0.78 });
  });
  it('render: an unstyled subtitle is drawn at 47 % / 75 %; an explicit one where it says', () => {
    const t: Timeline = {
      canvas: { ratio: '9:16' },
      tracks: [{ track_id: 'subtitle', kind: 'subtitle', clips: [{ clip_id: 's', start_ms: 0, end_ms: 1000, text: 'Sub' }, { clip_id: 'o', start_ms: 1000, end_ms: 2000, text: 'Lama', style: { x: 0.5, y: 0.78 } }] }],
    };
    const plan = buildRenderPlan(t, new Map(), { ...DEFAULT_RENDER, short_side: 1080 }, 'C:/f/arialbd.ttf', 'C:/f/arial.ttf');
    const [s, o] = plan.graph.split('drawtext=').slice(1);
    expect(s).toContain('x=508-text_w/2:y=1440-text_h/2'); // 0.47 × 1080 = 507.6, 0.75 × 1920
    expect(o).toContain('x=540-text_w/2:y=1498-text_h/2');
  });
});

describe('Des 2026: zoom lebih halus', () => {
  it('ZOOM_Y_BAWAAN is the shared vertical anchor (above the middle, away from the caption)', () => {
    expect(ZOOM_Y_BAWAAN).toBe(0.42);
    expect(core.ZOOM_Y_BAWAAN).toBe(0.42);
    expect(ZOOM_Y_BAWAAN).toBeLessThan(CAPTION_POS.y - 0.12);
  });
  it('zoom_through is a bell: ramps in, peaks at ZT_PEAK, eases back to 1 — no snap at the end', () => {
    const zt = validateEffect({ type: 'zoom_through', scale: 1.4 });
    for (const len of [300, 1050]) {
      expect(zoomAt(zt, 0, len)).toBeCloseTo(1, 9);
      expect(zoomAt(zt, ZT_PEAK * len, len)).toBeCloseTo(1.4, 9);
      expect(zoomAt(zt, len, len)).toBeCloseTo(1, 9);
      // The last frame before the end is already (almost) back at 1: the old curve was at 1.4 there.
      expect(zoomAt(zt, len - 1000 / 30, len) - 1).toBeLessThan(0.01);
    }
    expect(throughShape(0)).toBe(0);
    expect(throughShape(1)).toBeCloseTo(0, 12);
    // Rising then falling, never above the peak.
    let prev = 0;
    for (let p = 0.01; p <= 1; p += 0.01) {
      const v = throughShape(p);
      expect(v).toBeLessThanOrEqual(1 + 1e-12);
      if (p < ZT_PEAK) expect(v).toBeGreaterThanOrEqual(prev);
      else if (p > ZT_PEAK + 0.011) expect(v).toBeLessThanOrEqual(prev);
      prev = v;
    }
  });
  it('preview = render for the bell and the smootherstep ramp (200 points)', () => {
    for (const e of [validateEffect({ type: 'zoom_through', scale: 1.4 }), validateEffect({ type: 'zoom', scale: 1.3 }), validateEffect({ type: 'zoom', scale: 1.2, ramp_ms: 1500 })]) {
      const ex = zoomExpr(e, 2000, 3050);
      for (let i = 0; i <= 200; i++) {
        const ms = 2000 + (1050 * i) / 200;
        expect(ff(ex, ms / 1000)).toBeCloseTo(zoomAt(e, ms - 2000, 1050), 3);
      }
    }
  });
  it('smooth zoom starts and lands without a jolt (speed and acceleration ~0 at the ramp ends)', () => {
    const z = validateEffect({ type: 'zoom', scale: 1.3 });
    const f = (ms: number) => zoomAt(z, ms, 3000);
    const step = 1000 / 30;
    // first frame step tiny, largest step per frame small (600 ms ramp, 0.3 zoom)
    expect(f(step) - 1).toBeLessThan(0.001);
    let maxD = 0;
    for (let ms = 0; ms < 3000; ms += step) maxD = Math.max(maxD, Math.abs(f(ms + step) - f(ms)));
    expect(maxD).toBeLessThan(0.035); // 0.3 × 1.875 (peak smootherstep speed) / 18 frames
    // Smootherstep is flatter at the start than the old cosine ramp.
    expect(easeOf('mulus', 0.1)).toBeLessThan(0.5 - 0.5 * Math.cos(Math.PI * 0.1));
  });
  it('mulus / kurva: preview formula = render expression (the per-segment fallback too)', () => {
    expect(KF_EASES).toEqual(expect.arrayContaining(['mulus', 'kurva']));
    for (const e of ['mulus', 'kurva'] as const) {
      expect(easeOf(e, 0)).toBeCloseTo(0, 12);
      expect(easeOf(e, 1)).toBeCloseTo(1, 12);
      for (const p of [0.1, 0.3, 0.5, 0.9]) expect(ff(easeExpr(e, String(p)), 0)).toBeCloseTo(easeOf(e, p), 12);
    }
  });
});

describe('Des 2026: kurva — lintasan halus melewati keyframe', () => {
  const path = validateKeyframes([
    { at_ms: 0, x: 0, y: 0 },
    { at_ms: 400, x: 0.1, y: 0.05, ease: 'kurva' },
    { at_ms: 900, x: 0.25, y: 0.02, ease: 'kurva' },
    { at_ms: 1300, x: 0.3, y: -0.1, ease: 'kurva', scale: 1.2 },
    { at_ms: 2000, x: 0.1, y: -0.1, ease: 'kurva' },
  ]);
  it('passes through every keyframe; render expression = preview at every frame', () => {
    for (const k of path) expect(keyframeAt(path, k.at_ms).x).toBeCloseTo(k.x, 9);
    for (const prop of ['x', 'y', 'scale'] as const) {
      const e = kfExpr(path, prop, 't');
      for (let ms = -100; ms <= 2200; ms += 1000 / 30) expect(Math.abs(ff(e, ms / 1000) - keyframeAt(path, ms)[prop])).toBeLessThan(1e-4);
    }
  });
  it('speed carries through the inner keyframes (no stop, no kink); the ends keep the path trend', () => {
    const d = (ms: number, h = 0.5) => (keyframeAt(path, ms + h).x - keyframeAt(path, ms - h).x) / (2 * h);
    for (const k of path.slice(1, -1)) {
      const left = (keyframeAt(path, k.at_ms).x - keyframeAt(path, k.at_ms - 1).x) / 1;
      const right = (keyframeAt(path, k.at_ms + 1).x - keyframeAt(path, k.at_ms).x) / 1;
      expect(Math.abs(left - right)).toBeLessThan(2e-5);
    }
    // PCHIP end rule: already moving the way the path goes (x rises at the start, falls at the end).
    expect(kurvaSlope(path, 0, 'x')).toBeGreaterThan(0);
    expect(kurvaSlope(path, path.length - 1, 'x')).toBeLessThan(0);
    expect(d(1)).toBeCloseTo(kurvaSlope(path, 0, 'x'), 4);
    // A lone kurva segment = its secant at both ends (a straight line).
    const two = validateKeyframes([{ at_ms: 0 }, { at_ms: 1000, x: 0.2, ease: 'kurva' }]);
    expect(keyframeAt(two, 250).x).toBeCloseTo(0.05, 9);
    // A peak keyframe stops (no overshoot past it).
    expect(kurvaSlope(path, 3, 'x')).toBe(0);
    // Inner keyframe moving on: not zero speed (the 'ease' curve would stop there).
    expect(Math.abs(d(400))).toBeGreaterThan(1e-5);
  });
  it('never overshoots between two keyframes (monotone), flat segment stays flat', () => {
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1]!, path[i]!];
      for (let ms = a.at_ms; ms <= b.at_ms; ms += 10) {
        const v = keyframeAt(path, ms);
        expect(v.x).toBeGreaterThanOrEqual(Math.min(a.x, b.x) - 1e-9);
        expect(v.x).toBeLessThanOrEqual(Math.max(a.x, b.x) + 1e-9);
      }
    }
    expect(keyframeAt(path, 1700).y).toBeCloseTo(-0.1, 9);
  });
  it('a split keeps exactly the same motion (extra anchor keyframe kept on a kurva side)', () => {
    for (const [from, to] of [
      [500, 1100],
      [0, 950],
      [1350, 2000],
    ] as const) {
      const part = sliceKeyframes(path, from, to)!;
      for (let ms = from; ms < to; ms += 20) {
        const a = keyframeAt(path, ms);
        const b = keyframeAt(part, ms - from);
        expect(b.x).toBeCloseTo(a.x, 9);
        expect(b.y).toBeCloseTo(a.y, 9);
      }
      expect(validateKeyframes(part)).toHaveLength(part.length);
    }
  });
});

describe('Des 2026: tracking halus (Lacak objek)', () => {
  const geo = { src: { w: 1080, h: 1920 }, canvas: { w: 1080, h: 1920 }, cover: false };
  // 15 samples/s for 4 s: a slow sway plus tracker noise (seeded, reproducible).
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const clean = (t: number) => 0.5 + 0.2 * Math.sin(2 * Math.PI * 0.25 * t);
  const pts = Array.from({ length: 61 }, (_, i) => {
    const t = i / 15;
    return { t, x: clean(t) - 0.05 + 0.01 * gauss(), y: 0.4 + 0.01 * gauss(), w: 0.1, h: 0.1 };
  });
  const o = { video: { start_ms: 0, in_ms: 0 }, text: { start_ms: 0, end_ms: 4000 }, base: { x: 0.5, y: 0.45 }, geo };
  /** The old rule: every N-th raw sample, linear. */
  const oldKfs = () => {
    const inside = pts.map((p) => ({ at_ms: Math.round(p.t * 1000), x: p.x + p.w / 2 - 0.5, y: p.y + p.h / 2 - 0.45, scale: 1, opacity: 1, ease: 'linear' as const }));
    const step = (inside.length - 1) / 19;
    return Array.from({ length: 20 }, (_, i) => inside[Math.round(i * step)]!) as Keyframe[];
  };
  /** Jitter: RMS of the frame-to-frame acceleration of (followed − true) position at 30 fps. */
  const rough = (kfs: readonly Keyframe[]) => {
    const e = Array.from({ length: 121 }, (_, i) => keyframeAt(kfs, (i * 1000) / 30).x - (clean(i / 30) - 0.5));
    let s = 0;
    for (let i = 1; i + 1 < e.length; i++) s += (e[i + 1]! - 2 * e[i]! + e[i - 1]!) ** 2;
    return Math.sqrt(s / (e.length - 2));
  };
  const worstOf = (kfs: readonly Keyframe[], from = 0, to = 4000) => {
    let w = 0;
    for (let ms = from; ms <= to; ms += 1000 / 30) w = Math.max(w, Math.abs(keyframeAt(kfs, ms).x - (clean(ms / 1000) - 0.5)));
    return w;
  };
  it('≤ 20 keyframes, kurva, valid, much smoother than before, still on the object', () => {
    const kfs = followTextKeyframes(pts, o);
    expect(kfs.length).toBeLessThanOrEqual(20);
    expect(kfs.length).toBeGreaterThan(3);
    expect(kfs.every((k) => k.ease === 'kurva')).toBe(true);
    expect(validateKeyframes(kfs)).toHaveLength(kfs.length);
    expect(rough(kfs)).toBeLessThan(rough(oldKfs()) / 3);
    expect(worstOf(kfs, 300, 3700)).toBeLessThan(0.015); // on the object (noise σ 0.01)
    expect(worstOf(kfs)).toBeLessThan(worstOf(oldKfs()));
  });
  it('smoothing keeps a steady motion exact (ends too) and has no lag', () => {
    const line = Array.from({ length: 30 }, (_, i) => ({ at: i * 66, x: 0.1 + i * 0.01, y: 0.3 }));
    const sm = smoothPath(line);
    sm.forEach((p, i) => {
      expect(p.x).toBeCloseTo(line[i]!.x, 9);
      expect(p.y).toBeCloseTo(0.3, 9);
    });
    // Few points: all kept; many: at most the budget, first and last always.
    expect(simplifyPath(line.slice(0, 5))).toEqual([0, 1, 2, 3, 4]);
    const idx = simplifyPath(smoothPath(pts.map((p) => ({ at: p.t * 1000, x: p.x, y: p.y }))));
    expect(idx.length).toBeLessThanOrEqual(20);
    expect(idx[0]).toBe(0);
    expect(idx.at(-1)).toBe(pts.length - 1);
  });
});

describe('Des 2026: sambungan antar klip (cut to cut)', () => {
  it('sourceContinues: a split clip continues; a jump in the same file, another file, another speed = cut', () => {
    const a = { start_ms: 0, end_ms: 1000, in_ms: 500, media: V };
    expect(sourceContinues(a, { start_ms: 1000, end_ms: 2000, in_ms: 1500, media: V }, 1000)).toBe(true);
    expect(sourceContinues(a, { start_ms: 1000, end_ms: 2000, in_ms: 1700, media: V }, 1000)).toBe(false); // jump cut
    expect(sourceContinues(a, { start_ms: 1000, end_ms: 2000, in_ms: 1500, media: V2 }, 1000)).toBe(false);
    expect(sourceContinues(a, { start_ms: 1000, end_ms: 2000, in_ms: 1500, media: V, speed: 2 }, 1000)).toBe(false);
    expect(sourceContinues(a, null, 1000)).toBe(false);
    // Evaluated at the same instant: a b-roll boundary in the middle of the video clip.
    expect(sourceContinues({ start_ms: 0, end_ms: 4000, in_ms: 0, media: V }, { start_ms: 2000, end_ms: 4000, in_ms: 2000, media: V }, 3000)).toBe(true);
  });
  it('sourceHandleMs: spare source before / after (speed applied); frozen / reversed = no limit', () => {
    const c = { start_ms: 1000, end_ms: 2000, in_ms: 600, media: V };
    expect(sourceHandleMs(c, 'before', 1000, 8000)).toBe(600);
    expect(sourceHandleMs(c, 'after', 2000, 8000)).toBe(8000 - 1600);
    expect(sourceHandleMs({ ...c, speed: 2 }, 'before', 1000, 8000)).toBe(300);
    expect(sourceHandleMs(c, 'after', 2000, null)).toBe(Infinity);
    expect(sourceHandleMs({ ...c, freeze: true }, 'before', 1000, 8000)).toBe(Infinity);
  });
  it('transitionHalf: limited by real footage; under 2 frames → hard cut', () => {
    const base = { want: 12, framesA: 30, framesB: 30, fps: 30 };
    expect(transitionHalf({ ...base, handleAms: Infinity, handleBms: Infinity })).toBe(12);
    expect(transitionHalf({ ...base, handleAms: 500, handleBms: 500 })).toBe(12);
    expect(transitionHalf({ ...base, handleAms: 5000, handleBms: 100 })).toBe(3);
    expect(transitionHalf({ ...base, handleAms: 5000, handleBms: 40 })).toBe(0); // 1 frame of footage: hard cut
    expect(transitionHalf({ ...base, handleAms: 0, handleBms: 5000 })).toBe(0);
    expect(MIN_TRANSITION_HALF).toBe(2);
    // A short transition that wants 1 frame and has the footage keeps it (not handle-limited).
    expect(transitionHalf({ ...base, want: 1, handleAms: 5000, handleBms: 5000 })).toBe(1);
  });
  it('render: no frozen-frame blend — clip from its source start gets a hard cut; with footage a real blend', () => {
    const mk = (inB: number): Timeline => ({
      tracks: [
        { track_id: 'v', kind: 'video', clips: [
          { clip_id: 'a', start_ms: 0, end_ms: 1000, in_ms: 0, media: V },
          { clip_id: 'b', start_ms: 1000, end_ms: 2000, in_ms: inB, media: V2, transition: { type: 'dissolve', ms: 400 } },
        ] },
      ],
    });
    const noHandle = buildRenderPlan(mk(0), inputs, { ...DEFAULT_RENDER, short_side: 360 }, null).graph;
    expect(noHandle).not.toContain('xfade');
    expect(noHandle).not.toContain('tpad=start_mode=clone');
    const withHandle = buildRenderPlan(mk(1000), inputs, { ...DEFAULT_RENDER, short_side: 360 }, null).graph;
    expect(withHandle).toContain('xfade=transition=fade:duration=0.4');
    expect(withHandle).not.toContain('tpad=start_mode=clone');
    expect(transitionHalves(visualSegments(mk(0), 30), 30, () => true, () => 8000)).toEqual([0, 0]);
    expect(transitionHalves(visualSegments(mk(100), 30), 30, () => true, () => 8000)).toEqual([0, 3]);
    // Without the source lengths (old callers) nothing changes.
    expect(transitionHalves(visualSegments(mk(0), 30), 30, () => true)).toEqual([0, 6]);
  });
  it(`render: ${JOIN_FADE_MS} ms anti-click fade on the sound at every cut, none inside a split, none over an own fade`, () => {
    const t: Timeline = {
      tracks: [
        { track_id: 'v', kind: 'video', clips: [
          { clip_id: 'a', start_ms: 0, end_ms: 1000, in_ms: 0, media: V },
          { clip_id: 'b', start_ms: 1000, end_ms: 2000, in_ms: 1000, media: V }, // split: continues
          { clip_id: 'c', start_ms: 2000, end_ms: 3000, in_ms: 2600, media: V }, // jump cut
          { clip_id: 'd', start_ms: 3000, end_ms: 4000, in_ms: 0, media: V2, fade_in_ms: 200 }, // own fade-in
        ] },
      ],
    };
    const g = buildRenderPlan(t, inputs, { ...DEFAULT_RENDER, short_side: 360 }, null).graph;
    const audio = (k: number) => g.split('\n').find((l) => l.endsWith(`[a${k}]`)) ?? g.match(new RegExp(`[^;\\n]*\\[a${k}\\]`))![0];
    const fadeIn = 'afade=t=in:st=0:d=0.008';
    const fadeOut = (lenS: string) => `afade=t=out:st=${lenS}:d=0.008`;
    expect(audio(0)).not.toContain('afade'); // a → b continues
    expect(audio(1)).not.toContain(fadeIn);
    expect(audio(1)).toContain(fadeOut('0.992')); // b → c jumps
    expect(audio(2)).toContain(fadeIn);
    expect(audio(2)).toContain(fadeOut('0.992')); // c → d other file
    expect(audio(3)).toContain('afade=t=in:st=0:d=0.200'); // its own fade, no extra 8 ms one
    expect(audio(3)).not.toContain(fadeIn);
    // Frame-exact: every piece still ends on its sample count.
    for (let k = 0; k < 4; k++) expect(audio(k)).toContain('atrim=end_sample=48000');
  });
});

describe('Des 2026: zoom lebih tajam (supersample saat zoom in)', () => {
  it('supersampleOf: only when zooming in with spare source detail, quarter steps, ≤ 2', () => {
    const zoomIn = validateKeyframes([{ at_ms: 0 }, { at_ms: 1000, scale: 1.35, ease: 'in' }]);
    expect(supersampleOf(zoomIn, 1080, 720)).toBe(1.25);
    expect(supersampleOf(validateKeyframes([{ at_ms: 0 }, { at_ms: 1000, scale: 3 }]), 2160, 720)).toBe(2);
    expect(supersampleOf(zoomIn, 720, 720)).toBe(1); // no more detail in the source
    expect(supersampleOf(validateKeyframes([{ at_ms: 0 }, { at_ms: 500, x: 0.1 }]), 2160, 720)).toBe(1); // no zoom
    expect(supersampleOf(undefined, 2160, 720)).toBe(1);
  });
  it('render: a zooming clip is fitted at k× and scaled down once with lanczos; others unchanged', () => {
    const big = new Map([['v_1', { path: 'C:/a.mp4', probe: { ...probe, width: 1080, height: 1920 } }]]);
    const t = (kfs?: Keyframe[]): Timeline => ({ tracks: [{ track_id: 'v', kind: 'video', clips: [{ clip_id: 'a', start_ms: 0, end_ms: 2000, media: V, ...(kfs ? { keyframes: kfs } : {}) }] }] });
    const g = buildRenderPlan(t(validateKeyframes([{ at_ms: 0 }, { at_ms: 1000, scale: 1.4, ease: 'in' }])), big, { ...DEFAULT_RENDER, short_side: 720 }, null).graph;
    expect(g).toContain('scale=900:1600:force_original_aspect_ratio=decrease,pad=900:1600');
    expect(g).toContain('scale=720:1280:flags=lanczos,setsar=1');
    const plain = buildRenderPlan(t(), big, { ...DEFAULT_RENDER, short_side: 720 }, null).graph;
    expect(plain).not.toContain('lanczos');
    expect(plain).toContain('scale=720:1280:force_original_aspect_ratio=decrease');
  });
});
