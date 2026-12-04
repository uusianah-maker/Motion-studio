import { describe, expect, it } from 'vitest';
import { COLOUR_TRANSITIONS, TRANSITIONS, transitionUsesSource } from '../src/storage/clipLook.js';
import { ZOOM_THROUGH_MS, ZT_PEAK, zoomAt, zoomThroughStart } from '../src/storage/effects.js';
import { DEFAULT_RENDER, buildRenderPlan, transitionHalves as renderHalves, visualSegments as renderSegments } from '../src/storage/render.js';
import { transitionHalves, transitionSpans, visualSegments } from '../src/storage/segments.js';
import type { Timeline } from '../src/storage/project.js';
import * as core from '../src/index.js';

const V = { media_id: 'm_1', version_id: 'v_1' };
const V2 = { media_id: 'm_2', version_id: 'v_2' };
const probe = { duration_ms: 8000, width: 640, height: 360, video_codec: 'h264', audio_codec: 'aac' };
const inputs = new Map([
  ['v_1', { path: 'C:/a.mp4', probe }],
  ['v_2', { path: 'C:/b.mp4', probe }],
]);

describe('Des 2026 ronde 2: one shared transition helper (render = preview)', () => {
  it('render.ts re-exports the pure segments.ts helpers (same functions)', () => {
    expect(renderHalves).toBe(transitionHalves);
    expect(renderSegments).toBe(visualSegments);
    expect(core.transitionSpans).toBe(transitionSpans);
  });
  it('back-to-back transitions on short clips: the middle clip only gives what is left (25 fps)', () => {
    const t: Timeline = {
      tracks: [
        { track_id: 'v', kind: 'video', clips: [
          { clip_id: 'a', start_ms: 0, end_ms: 1000, in_ms: 0, media: V },
          { clip_id: 'b', start_ms: 1000, end_ms: 1300, in_ms: 2000, media: V2, transition: { type: 'dissolve', ms: 400 } },
          { clip_id: 'c', start_ms: 1300, end_ms: 1600, in_ms: 2000, media: V, transition: { type: 'dissolve', ms: 600 } },
        ] },
      ],
    };
    const segs = visualSegments(t, 25);
    expect(transitionHalves(segs, 25, () => true, () => 8000)).toEqual([0, 5, 3]);
    const spans = transitionSpans(t, 25, () => true, () => 8000);
    expect(spans.map((s) => [s.clip.clip_id, s.prev.clip_id, s.at_ms, s.half_ms])).toEqual([
      ['b', 'a', 1000, 200],
      ['c', 'b', 1320, 120],
    ]);
  });
});

describe('Des 2026 ronde 2: flash / fade ke hitam are not limited by the spare source', () => {
  it('only the colour washes skip the clamp; every blend type keeps it', () => {
    expect([...COLOUR_TRANSITIONS].sort()).toEqual(['flash', 'hitam']);
    for (const tr of TRANSITIONS) expect(transitionUsesSource(tr)).toBe(!COLOUR_TRANSITIONS.includes(tr));
  });
  const mk = (type: 'flash' | 'hitam' | 'dissolve'): Timeline => ({
    tracks: [
      { track_id: 'v', kind: 'video', clips: [
        { clip_id: 'a', start_ms: 0, end_ms: 1000, in_ms: 0, media: V },
        { clip_id: 'b', start_ms: 1000, end_ms: 2000, in_ms: 0, media: V2, transition: { type, ms: 400 } }, // no pre-roll
      ] },
    ],
  });
  it('a clip from its source start: dissolve → hard cut, flash / hitam → full transition', () => {
    expect(transitionHalves(visualSegments(mk('dissolve'), 30), 30, () => true, () => 8000)).toEqual([0, 0]);
    expect(transitionHalves(visualSegments(mk('flash'), 30), 30, () => true, () => 8000)).toEqual([0, 6]);
    expect(transitionHalves(visualSegments(mk('hitam'), 30), 30, () => true, () => 8000)).toEqual([0, 6]);
  });
  it('the render blends them (fadewhite / fadeblack xfade)', () => {
    expect(buildRenderPlan(mk('dissolve'), inputs, { ...DEFAULT_RENDER, short_side: 360 }, null).graph).not.toContain('xfade');
    expect(buildRenderPlan(mk('flash'), inputs, { ...DEFAULT_RENDER, short_side: 360 }, null).graph).toContain('xfade=transition=fadewhite');
    expect(buildRenderPlan(mk('hitam'), inputs, { ...DEFAULT_RENDER, short_side: 360 }, null).graph).toContain('xfade=transition=fadeblack');
  });
});

describe('Des 2026 ronde 2: zoom-through span placed with its peak on the cut', () => {
  it('start = cut − round(ZT_PEAK · duration), clamped at 0; peak value at the cut', () => {
    expect(zoomThroughStart(3000, ZOOM_THROUGH_MS)).toBe(3000 - Math.round(ZT_PEAK * ZOOM_THROUGH_MS));
    expect(zoomThroughStart(50, ZOOM_THROUGH_MS)).toBe(0);
    const fx = { type: 'zoom_through' as const, scale: 1.5, x: 0.5, y: 0.42 };
    const start = zoomThroughStart(3000, ZOOM_THROUGH_MS);
    expect(zoomAt(fx, 3000 - start, ZOOM_THROUGH_MS)).toBeCloseTo(1.5, 3);
    expect(core.zoomThroughStart).toBe(zoomThroughStart);
  });
});
