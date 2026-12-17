import { describe, expect, it } from 'vitest';
import type { Timeline } from '../src/storage/timeline.js';
import { type Transcript, cuesToSubtitleOps } from '../src/storage/transcript.js';

/** Audit suara 17 Des (#12): subtitles from a transcript follow the clip speed. */
const t = {
  version_id: 'v_1',
  words: [
    { text: 'satu', start_ms: 2000, end_ms: 2600 },
    { text: 'dua', start_ms: 2600, end_ms: 3000 },
  ],
  cues: [
    { cue_id: 'cue_a', start_ms: 2000, end_ms: 3000, text: 'satu dua' },
    { cue_id: 'cue_b', start_ms: 7000, end_ms: 8000, text: 'tiga' },
  ],
} as unknown as Transcript;

const tl = (extra: Record<string, unknown>): Timeline =>
  ({
    tracks: [
      { track_id: 'video', kind: 'video', clips: [{ clip_id: 'c1', start_ms: 10_000, end_ms: 14_000, in_ms: 1000, media: { media_id: 'm_1', version_id: 'v_1' }, ...extra }] },
      { track_id: 'subtitle', kind: 'subtitle', clips: [] },
    ],
  }) as unknown as Timeline;

const subs = (extra: Record<string, unknown>) =>
  cuesToSubtitleOps(t, tl(extra)).ops.map((o) => o as unknown as { start_ms: number; duration_ms: number; words?: { start_ms: number; end_ms: number }[] });

describe('subtitle dari transkrip mengikuti kecepatan klip', () => {
  it('2x: times are halved and the later cue (inside the faster source span) is included', () => {
    const r = subs({ speed: 2 });
    expect(r.map((o) => [o.start_ms, o.duration_ms])).toEqual([
      [10_500, 500],
      [13_000, 500],
    ]);
    expect(r[0]!.words?.map((w) => [w.start_ms, w.end_ms])).toEqual([
      [0, 300],
      [300, 500],
    ]);
  });
  it('0.5x: times are stretched; only the source actually used gets a subtitle', () => {
    expect(subs({ speed: 0.5 }).map((o) => [o.start_ms, o.duration_ms])).toEqual([[12_000, 2000]]);
  });
  it('normal speed is unchanged', () => {
    expect(subs({}).map((o) => [o.start_ms, o.duration_ms])).toEqual([[11_000, 1000]]);
  });
  it('a reversed or frozen clip gets no subtitle and the reason is said in Indonesian', () => {
    expect(() => cuesToSubtitleOps(t, tl({ reverse: true }))).toThrow(/diputar mundur/);
    expect(() => cuesToSubtitleOps(t, tl({ freeze: true }))).toThrow(/dibuat diam/);
  });
});
