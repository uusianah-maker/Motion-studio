/**
 * Des 2026 (keluhan "cut to cut belum smooth", ronde 2): the visual runs of a timeline and the
 * frames of every incoming transition, as ONE pure module (no Node APIs) shared by the FFmpeg render
 * (render.ts) and the editor preview (apps/web previewCut.ts), so the preview blends exactly the
 * frames the render blends — also on back-to-back transitions, short clips and other frame rates.
 */
import { type JoinClip, type Transition, sourceHandleMs, transitionHalf, transitionUsesSource } from './clipLook.js';
import { contentEnd } from './overlay.js';

/** What the segment helpers need from a clip (core `Clip` and the web `Clip` both fit). */
export interface SegmentClip extends JoinClip {
  transition?: Transition;
}

export interface VisualSegment<C extends SegmentClip = SegmentClip> {
  /** Frame range [from, to) on the output frame grid. */
  from_frame: number;
  to_frame: number;
  /** The clip on screen (b-roll over video, like the preview); null = black + silence. */
  clip: C | null;
}

/** The timeline shape the helpers read (core `Timeline` and the web project timeline both fit). */
export interface SegmentTimeline<C extends SegmentClip> {
  tracks: readonly { kind: string; clips: readonly C[] }[];
}

const clipsOf = <C extends SegmentClip>(t: SegmentTimeline<C>, kind: string): C[] => t.tracks.filter((x) => x.kind === kind).flatMap((x) => [...x.clips]);
const clipAt = <C extends SegmentClip>(clips: readonly C[], ms: number): C | null => clips.find((c) => ms >= c.start_ms && ms < c.end_ms) ?? null;

/**
 * Split the timeline into runs where the same visual clip is on screen — exactly the preview's
 * rule: b-roll at time t, else the video track at t. The visual clip's own sound plays with it
 * (the preview plays the `<video>` element unmuted). Boundaries snap to the frame grid so audio
 * and video of every run have identical length and never drift.
 */
export function visualSegments<C extends SegmentClip>(t: SegmentTimeline<C>, fps: number): VisualSegment<C>[] {
  const frame = (ms: number) => Math.round((ms * fps) / 1000);
  const total = frame(contentEnd(t.tracks));
  const broll = clipsOf(t, 'broll');
  const video = clipsOf(t, 'video');
  const cuts = new Set<number>([0, total]);
  for (const c of [...broll, ...video]) for (const ms of [c.start_ms, c.end_ms]) cuts.add(Math.min(total, frame(ms)));
  const points = [...cuts].sort((a, b) => a - b);
  const out: VisualSegment<C>[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    if (b <= a) continue;
    const mid = ((a + 0.5) * 1000) / fps; // middle of the run's first frame
    const clip = clipAt(broll, mid) ?? clipAt(video, mid);
    const prev = out[out.length - 1];
    if (prev && prev.clip === clip && prev.to_frame === a) prev.to_frame = b;
    else out.push({ from_frame: a, to_frame: b, clip });
  }
  return out;
}

/**
 * Frames of the incoming transition's half (h) per visual segment; 0 = hard cut. Total xfade = 2h.
 * The outgoing run gives what is left after ITS own incoming half (back-to-back transitions).
 * Des 2026: with `sourceMs` (length of a clip's media; the render passes the probe) h is also
 * limited by the REAL spare source on both sides (`transitionHalf`): no more blending a cloned,
 * frozen first/last frame — too little footage = hard cut. Flash / fade-to-colour transitions are
 * not limited by the source (a held frame is invisible under the white / black).
 */
export function transitionHalves<C extends SegmentClip>(segments: readonly VisualSegment<C>[], fps: number, hasVideo: (c: C) => boolean, sourceMs?: (c: C) => number | null | undefined): number[] {
  const half = segments.map(() => 0);
  for (let k = 1; k < segments.length; k++) {
    const seg = segments[k]!;
    const prev = segments[k - 1]!;
    const c = seg.clip;
    if (!c?.transition || !prev.clip || prev.clip === c || prev.to_frame !== seg.from_frame) continue;
    if (seg.from_frame !== Math.round((c.start_ms * fps) / 1000)) continue; // only at the clip's own start
    if (!hasVideo(c) || !hasVideo(prev.clip)) continue;
    const want = Math.round((c.transition.ms * fps) / 1000 / 2);
    const framesA = prev.to_frame - prev.from_frame - half[k - 1]!;
    const framesB = seg.to_frame - seg.from_frame;
    const atMs = (seg.from_frame * 1000) / fps;
    const clamp = !!sourceMs && transitionUsesSource(c.transition.type);
    const handleAms = clamp ? sourceHandleMs(prev.clip, 'after', atMs, sourceMs(prev.clip)) : Infinity;
    const handleBms = clamp ? sourceHandleMs(c, 'before', c.start_ms, sourceMs(c)) : Infinity;
    const h = transitionHalf({ want, framesA, framesB, handleAms, handleBms, fps });
    if (h >= 1) half[k] = h;
  }
  return half;
}

/** One transition the way the render makes it: centred on the cut at `at_ms`, `half_ms` each side. */
export interface TransitionSpan<C extends SegmentClip = SegmentClip> {
  at_ms: number;
  half_ms: number;
  /** The incoming clip (it owns the transition). */
  clip: C;
  /** The outgoing clip. */
  prev: C;
}

/**
 * Every transition of the timeline at render frame rate `fps`, in timeline ms (the editor preview
 * draws these; the render blends the same frames). Same inputs as `transitionHalves`.
 */
export function transitionSpans<C extends SegmentClip>(t: SegmentTimeline<C>, fps: number, hasVideo: (c: C) => boolean, sourceMs?: (c: C) => number | null | undefined): TransitionSpan<C>[] {
  const segs = visualSegments(t, fps);
  const half = transitionHalves(segs, fps, hasVideo, sourceMs);
  const out: TransitionSpan<C>[] = [];
  for (let k = 1; k < segs.length; k++) {
    const h = half[k]!;
    if (h < 1) continue;
    out.push({ at_ms: (segs[k]!.from_frame * 1000) / fps, half_ms: (h * 1000) / fps, clip: segs[k]!.clip!, prev: segs[k - 1]!.clip! });
  }
  return out;
}
