import { describe, expect, it } from 'vitest';
import type { Clip } from '../src/api';
import { clipAt } from '../src/lib';
import { DEFAULT_RENDER, transitionHalves, visualSegments } from '../../../packages/core/dist/storage/render.js';
import { CUT_TOLERANCE_S, DRIFT_SETTLE_MS, PREVIEW_FPS, driftCorrect, isCut, poolKeyFor, previewHalfMs, previewTransitions, seekTolerance, sourceKeyOf, transitionAt } from '../src/previewCut';

const ref = (v: string) => ({ media_id: `m_${v}`, version_id: v });
const clip = (id: string, start: number, end: number, v: string | null, extra: Partial<Clip> = {}): Clip => ({ clip_id: id, start_ms: start, end_ms: end, in_ms: 0, ...(v ? { media: ref(v) } : {}), ...extra }) as Clip;
const lane = (clips: Clip[]) => (ms: number) => clipAt(clips, ms);

describe('poolKeyFor (preview cut swap)', () => {
  it('a split clip (source continues) shares the element of the clip before it', () => {
    const a = clip('a', 0, 1000, 'v1', { in_ms: 0 });
    const b = clip('b', 1000, 2000, 'v1', { in_ms: 1000 });
    const at = lane([a, b]);
    expect(poolKeyFor(a, at)).toBe('v1');
    expect(poolKeyFor(b, at)).toBe('v1');
  });
  it('a jump cut in the same file gets its own element (pre-seeked)', () => {
    const a = clip('a', 0, 1000, 'v1', { in_ms: 0 });
    const b = clip('b', 1000, 2000, 'v1', { in_ms: 1300 }); // 300 ms removed
    const c = clip('c', 2000, 3000, 'v1', { in_ms: 2300 }); // continues b
    const at = lane([a, b, c]);
    expect(poolKeyFor(a, at)).toBe('v1');
    expect(poolKeyFor(b, at)).toBe('v1#b');
    expect(poolKeyFor(c, at)).toBe('v1#b');
  });
  it('two jump cuts in a row alternate between distinct keys', () => {
    const a = clip('a', 0, 1000, 'v1', { in_ms: 0 });
    const b = clip('b', 1000, 2000, 'v1', { in_ms: 1200 });
    const c = clip('c', 2000, 3000, 'v1', { in_ms: 2400 });
    const at = lane([a, b, c]);
    expect(new Set([poolKeyFor(a, at), poolKeyFor(b, at), poolKeyFor(c, at)]).size).toBe(3);
  });
  it('other files, gaps and stabilised copies keep the plain source key', () => {
    const a = clip('a', 0, 1000, 'v1');
    const b = clip('b', 1000, 2000, 'v2');
    const c = clip('c', 2500, 3000, 'v1', { in_ms: 9000 });
    const at = lane([a, b, c]);
    expect(poolKeyFor(b, at)).toBe('v2');
    expect(poolKeyFor(c, at)).toBe('v1');
    expect(sourceKeyOf(clip('s', 0, 1, 'v3', { stabil: 'kuat' } as Partial<Clip>))).toBe('v3@kuat');
    expect(poolKeyFor(clip('n', 0, 1, null), at)).toBeNull();
  });
});

describe('seek tolerance on a clip change', () => {
  it('a real cut while playing seeks within one frame; normal play keeps 0.3 s; paused is exact', () => {
    expect(seekTolerance({ playing: true, stepped: false, rate: 1, cut: true })).toBe(CUT_TOLERANCE_S);
    expect(seekTolerance({ playing: true, stepped: false, rate: 1, cut: false })).toBe(0.3);
    expect(seekTolerance({ playing: false, stepped: false, rate: 1, cut: true })).toBe(0.04);
  });
  it('isCut: split clip no, jump cut / other file / first clip yes', () => {
    const a = clip('a', 0, 1000, 'v1', { in_ms: 0 });
    expect(isCut(a, clip('b', 1000, 2000, 'v1', { in_ms: 1000 }), 1000)).toBe(false);
    expect(isCut(a, clip('b', 1000, 2000, 'v1', { in_ms: 1150 }), 1000)).toBe(true);
    expect(isCut(a, clip('b', 1000, 2000, 'v2', { in_ms: 1000 }), 1000)).toBe(true);
    expect(isCut(null, a, 0)).toBe(true);
    expect(isCut(a, a, 500)).toBe(false);
  });
});

describe('driftCorrect (preview clock)', () => {
  const base = { now: 1200, clipStart: 1000, clipEnd: 2000, sameClip: true, sinceMs: 500, driftMs: 50 };
  it('nudges 20 % toward the video for a settled clip', () => expect(driftCorrect(base)).toBeCloseTo(1210));
  it('never moves the clock back before the clip start (no stall over a cut)', () => {
    expect(driftCorrect({ ...base, now: 1005, driftMs: -200, sinceMs: 1000 })).toBe(1000);
  });
  it('does nothing just after a swap, for another clip, or for a big drift', () => {
    expect(driftCorrect({ ...base, sinceMs: DRIFT_SETTLE_MS - 1 })).toBe(1200);
    expect(driftCorrect({ ...base, sameClip: false })).toBe(1200);
    expect(driftCorrect({ ...base, driftMs: 400 })).toBe(1200);
    expect(driftCorrect({ ...base, driftMs: Number.NaN })).toBe(1200);
  });
});

describe('preview transitions = render transitions (shared core helper)', () => {
  const dur = (ms: number) => () => ms;
  const tr = (type = 'dissolve', ms = 400) => ({ type, ms }) as Clip['transition'];
  const tl = (...clips: Clip[]) => ({ tracks: [{ kind: 'video', clips }] });
  const half = (prev: Clip, c: Clip, d: (c: Clip) => number | null | undefined, fps = PREVIEW_FPS) => previewHalfMs(previewTransitions(tl(prev, c), d, () => true, fps), c);
  it('incoming clip at in_ms 0 has no pre-roll → hard cut', () => {
    const prev = clip('a', 0, 2000, 'v1', { in_ms: 0 });
    const c = clip('b', 2000, 4000, 'v2', { in_ms: 0, transition: tr() });
    expect(half(prev, c, dur(60_000))).toBe(0);
  });
  it('outgoing clip at the end of its source → hard cut', () => {
    const prev = clip('a', 0, 2000, 'v1', { in_ms: 3000 }); // source 3000..5000 of a 5000 ms file
    const c = clip('b', 2000, 4000, 'v2', { in_ms: 2000, transition: tr() });
    expect(half(prev, c, dur(5000))).toBe(0);
  });
  it('enough handles → the full half, frame-quantised', () => {
    const prev = clip('a', 0, 2000, 'v1', { in_ms: 0 });
    const c = clip('b', 2000, 4000, 'v2', { in_ms: 1000, transition: tr() });
    expect(half(prev, c, dur(60_000))).toBeCloseTo((6 * 1000) / PREVIEW_FPS);
  });
  it('a small handle limits the half (≥ 2 frames kept)', () => {
    const prev = clip('a', 0, 2000, 'v1', { in_ms: 0 });
    const c = clip('b', 2000, 4000, 'v2', { in_ms: 100, transition: tr() }); // 100 ms = 3 frames
    expect(half(prev, c, dur(60_000))).toBeCloseTo((3 * 1000) / PREVIEW_FPS);
  });
  it('unknown media length does not limit the outgoing side; no prev / no transition → 0', () => {
    const prev = clip('a', 0, 2000, 'v1', { in_ms: 0 });
    const c = clip('b', 2000, 4000, 'v2', { in_ms: 1000, transition: tr() });
    expect(half(prev, c, () => undefined)).toBeGreaterThan(0);
    expect(previewHalfMs(previewTransitions(tl(c), dur(60_000)), c)).toBe(0);
    expect(half(prev, clip('x', 2000, 3000, 'v1'), dur(1))).toBe(0);
  });
  it('flash / fade ke hitam are not limited by the source (a held frame is invisible under the colour)', () => {
    const prev = clip('a', 0, 2000, 'v1', { in_ms: 0 });
    for (const type of ['flash', 'hitam']) {
      const c = clip('b', 2000, 4000, 'v2', { in_ms: 0, transition: tr(type) }); // no pre-roll at all
      expect(half(prev, c, dur(60_000))).toBeCloseTo((6 * 1000) / PREVIEW_FPS);
    }
    const blend = clip('b', 2000, 4000, 'v2', { in_ms: 0, transition: tr('geser_kiri') });
    expect(half(prev, blend, dur(60_000))).toBe(0);
  });
  it('the project render fps is the render default', () => {
    expect(PREVIEW_FPS).toBe(DEFAULT_RENDER.fps);
  });

  // The render's own numbers: core render.ts transitionHalves over visualSegments.
  const renderHalvesMs = (t: { tracks: { kind: string; clips: Clip[] }[] }, d: (c: Clip) => number | null | undefined, fps: number) => {
    const segs = visualSegments(t as never, fps);
    return transitionHalves(segs, fps, () => true, d as never).map((h) => (h * 1000) / fps);
  };
  const previewHalvesMs = (t: { tracks: { kind: string; clips: Clip[] }[] }, d: (c: Clip) => number | null | undefined, fps: number) => {
    const spans = previewTransitions(t, d, () => true, fps);
    return visualSegments(t as never, fps).map((s, k) => (k === 0 || !s.clip ? 0 : (spans.find((x) => x.clip === s.clip && Math.abs(x.at_ms - (s.from_frame * 1000) / fps) < 1e-6)?.half_ms ?? 0)));
  };
  // Back-to-back transitions on short clips: the middle clip gives its frames to BOTH transitions.
  const backToBack = () => ({
    tracks: [
      {
        kind: 'video',
        clips: [
          clip('a', 0, 1000, 'v1', { in_ms: 0 }),
          clip('b', 1000, 1300, 'v2', { in_ms: 2000, transition: tr('dissolve', 400) }),
          clip('c', 1300, 1600, 'v3', { in_ms: 2000, transition: tr('dissolve', 600) }),
          clip('d', 1600, 3000, 'v4', { in_ms: 2000, transition: tr('flash', 1000) }),
        ],
      },
    ],
  });
  for (const fps of [30, 25, 24, 60]) {
    it(`back-to-back transitions on short clips: preview halves = render halves at ${fps} fps`, () => {
      const t = backToBack();
      const r = renderHalvesMs(t, dur(60_000), fps);
      expect(previewHalvesMs(t, dur(60_000), fps)).toEqual(r);
      expect(r.filter((h) => h > 0).length).toBeGreaterThan(1);
    });
  }
  it('at 25 fps the outgoing short clip only gives what is left after its own incoming half', () => {
    const t = backToBack();
    const fps = 25;
    // b: 1000..1300 = 8 frames (25..33). Into b: want round(0.4*25/2)=5 → 5. Into c: want 8, framesA = 8 − 5 = 3, framesB = 7 → 3.
    expect(renderHalvesMs(t, dur(60_000), fps).map((ms) => Math.round((ms * fps) / 1000))).toEqual([0, 5, 3, 4]);
    // The old per-clip preview math (whole clip length, no subtraction, fixed 30 fps) gave 9 frames here.
    const spans = previewTransitions(t, dur(60_000), () => true, fps);
    expect(previewHalfMs(spans, t.tracks[0]!.clips[2]!)).toBeCloseTo((3 * 1000) / fps);
  });
  it('transitionAt gives the xfade progress centred on the cut (0.5 at the cut)', () => {
    const prev = clip('a', 0, 2000, 'v1', { in_ms: 0 });
    const c = clip('b', 2000, 4000, 'v2', { in_ms: 1000, transition: tr() });
    const spans = previewTransitions(tl(prev, c), dur(60_000));
    expect(transitionAt(spans, 2000)?.p).toBeCloseTo(0.5);
    expect(transitionAt(spans, 1900)?.p).toBeCloseTo(0.5 - 100 / 400);
    expect(transitionAt(spans, 2100)?.type).toBe('dissolve');
    expect(transitionAt(spans, 1700)).toBeNull();
    expect(transitionAt(spans, 2200)).toBeNull();
  });
});
