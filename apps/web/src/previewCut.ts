/**
 * Des 2026 (keluhan "cut to cut belum smooth" di editor): pure helpers for the timeline preview's
 * cut handling (no DOM, no network) so they can be unit-tested in Node. Preview.tsx uses them.
 */
import { type TransitionType, sourceContinues } from '../../../packages/core/dist/storage/clipLook.js';
import { type TransitionSpan, transitionSpans } from '../../../packages/core/dist/storage/segments.js';
import type { Clip } from './api';

/** The project's render frame rate (core DEFAULT_RENDER.fps: the editor always renders at it); the preview quantises transitions like it. */
export const PREVIEW_FPS = 30;

/** While playing, the editor (timeline line, panels) gets the playhead at most this often; the picture itself still updates every frame. */
export const PLAYHEAD_PUBLISH_MS = 66;

/** Seek tolerance (s) when the element on screen switches to a different clip that is a real cut: about one frame. */
export const CUT_TOLERANCE_S = 1 / 30;

/** Drift correction waits this long after a clip starts (the element is still settling after the swap). */
export const DRIFT_SETTLE_MS = 150;

/** The source an element plays for a clip (a stabilised clip plays its stabilised copy). */
export const sourceKeyOf = (c: Clip | null | undefined): string | null => (c?.media ? (c.stabil ? `${c.media.version_id}@${c.stabil}` : c.media.version_id) : null);

/**
 * Pool key of a visual clip: which <video> element plays it. A run of clips whose source simply
 * continues (a split clip) shares one key, so it plays straight through in one element. A clip that
 * CUTS from the clip right before it in the SAME file (a jump cut) gets its own key `source#clip_id`,
 * so it can be loaded and pre-seeked in a hidden element and the cut is a swap, not a seek.
 * `visualAt(ms)` = the visual clip on screen at `ms` (b-roll over video).
 */
export function poolKeyFor(c: Clip | null | undefined, visualAt: (ms: number) => Clip | null): string | null {
  const base = sourceKeyOf(c);
  if (!c || !base) return null;
  let cur: Clip = c;
  for (let guard = 0; guard < 200; guard++) {
    const prev = visualAt(cur.start_ms - 1);
    if (!prev || prev === cur || prev.end_ms !== cur.start_ms || sourceKeyOf(prev) !== base) return base;
    if (!sourceContinues(prev, cur, cur.start_ms)) return `${base}#${cur.clip_id}`;
    cur = prev;
  }
  return base;
}

/**
 * Seek tolerance (s) for a media element. `cut` = the element just switched to a clip that does not
 * continue the source it was playing: then the jump is performed exactly (even a 100 ms jump cut),
 * instead of being swallowed by the loose while-playing tolerance.
 */
export function seekTolerance(o: { playing: boolean; stepped: boolean; rate: number; cut: boolean }): number {
  if (!o.playing || o.stepped) return 0.04;
  if (o.cut) return CUT_TOLERANCE_S;
  return 0.3 * Math.max(1, o.rate);
}

/** True when an element that showed clip `prev` now shows `next` across a real cut (not a split clip). */
export function isCut(prev: Clip | null | undefined, next: Clip, atMs: number): boolean {
  if (!prev) return true;
  if (prev.clip_id === next.clip_id) return false;
  return !sourceContinues(prev, next, atMs);
}

/**
 * Drift correction of the preview clock toward the playing video (the tick loop). Returns the new
 * timeline time, or `now` unchanged when no correction applies: only for the same clip as the previous
 * tick, after it has played `DRIFT_SETTLE_MS`, for a small drift; never before the clip's start (the
 * old nudge could drag the clock back across a cut and make the cut stall or repeat).
 */
export function driftCorrect(o: { now: number; clipStart: number; clipEnd: number; sameClip: boolean; sinceMs: number; driftMs: number }): number {
  if (!o.sameClip || o.sinceMs < DRIFT_SETTLE_MS || o.now < o.clipStart || o.now >= o.clipEnd) return o.now;
  if (!Number.isFinite(o.driftMs) || Math.abs(o.driftMs) >= 250) return o.now;
  return Math.max(o.clipStart, o.now + o.driftMs * 0.2);
}

/**
 * Every transition of the timeline exactly as the render makes it (core segments.ts
 * `transitionSpans`, the SAME code the render runs): per visual segment, frame-quantised at the
 * render fps, the outgoing run giving only what is left after its own incoming transition, limited
 * by the spare source around the cut (not for flash / fade ke hitam); too little → hard cut (no span).
 * `durOf` = length of a clip's media (unknown → no limit), `hasVideo` = the clip has a picture.
 */
export function previewTransitions(timeline: { tracks: readonly { kind: string; clips: readonly Clip[] }[] }, durOf: (c: Clip) => number | null | undefined, hasVideo: (c: Clip) => boolean = (c) => !!c.media, fps = PREVIEW_FPS): TransitionSpan<Clip>[] {
  return transitionSpans(timeline, fps, hasVideo, durOf);
}

/** The transition on screen at timeline time `t`: its type and xfade progress (0.5 at the cut), or null. */
export function transitionAt(spans: readonly TransitionSpan<Clip>[], t: number): { type: TransitionType; p: number; span: TransitionSpan<Clip> } | null {
  for (const s of spans) {
    if (Math.abs(t - s.at_ms) < s.half_ms && s.clip.transition) return { type: s.clip.transition.type, p: 0.5 + (t - s.at_ms) / (2 * s.half_ms), span: s };
  }
  return null;
}

/** Half (ms) of the transition INTO clip `c` (0 = hard cut), from `previewTransitions`. */
export function previewHalfMs(spans: readonly TransitionSpan<Clip>[], c: Clip): number {
  return spans.find((s) => s.clip === c)?.half_ms ?? 0;
}
