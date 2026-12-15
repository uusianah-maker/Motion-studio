import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { blurAt, placeOnCanvas } from '../../../../packages/core/dist/storage/framing.js';
import { zoomAt } from '../../../../packages/core/dist/storage/effects.js';
import { type KfValues, keyframeAt, keyframeCss } from '../../../../packages/core/dist/storage/keyframes.js';
import { effectiveStyle } from '../../../../packages/core/dist/storage/textStyle.js';
import { KeyframeHandles } from './KeyframeHandles';
import { PlayerBar } from './PlayerBar';
import { DepanLayer } from './DepanLayer';
import { DEFAULT_DUCK, duckGainAt, effectiveLook, effectiveLut, fadeGainAt, lookCss, speechRanges, transitionCss } from '../../../../packages/core/dist/storage/clipLook.js';
import { orientCss, sourceAt } from '../../../../packages/core/dist/storage/clipMotion.js';
import { applyAudioFx, resumeAudioFx } from '../audioFx';
import { useLutValues } from '../lutPreview';
import { type LoadedBrand, ensureAsetFont } from '../brand';
import { fontRef } from '../../../../packages/core/dist/storage/textStyle.js';
import type { Api, Clip, Media, Project } from '../api';
import type { TextStyle } from '../../../../packages/core/dist/storage/textStyle.js';
import { TextOverlay } from './TextOverlay';
import { OverlayLayer } from './OverlayLayer';
import { type Overlay, contentEnd } from '../../../../packages/core/dist/storage/overlay.js';
import { CANVAS_RATIOS, type CanvasRatio, aspectCss, clipAt, safeInsets, sourceSeconds } from '../lib';
import { PLAYHEAD_PUBLISH_MS, driftCorrect, isCut, poolKeyFor, previewTransitions, seekTolerance, transitionAt } from '../previewCut';

type Layer = 'visual' | 'audio';

/** Pool of <video> elements for the picture (on screen + the next sources ready). */
const POOL = 3;
/** The first clip of a layer that starts at or after `ms`. */
const nextOf = (clips: Clip[], ms: number): Clip | null => clips.filter((c) => c.media && c.start_ms >= ms).sort((a, b) => a.start_ms - b.start_ms)[0] ?? null;

/**
 * Timeline preview (W07). The timeline clock drives everything: video/b-roll (b-roll on top),
 * the audio track and text/subtitle overlays all follow the same playhead. Media elements are
 * re-seeked when they drift (>0.3 s while playing, exact while paused). Bytes come through
 * short-lived signed URLs; nothing is decoded on the server.
 */
export function Preview({
  api,
  project,
  media,
  playhead,
  setPlayhead,
  playing,
  setPlaying,
  onRatio,
  busy,
  selectedClipId = null,
  onSelectClip,
  boxPick = null,
  styleDraft = null,
  onMoveText,
  brand = null,
  onBrandLogo,
  overlayDraft = null,
  onMoveOverlay,
  kfMode = false,
  onKeyframe,
}: {
  api: Api;
  project: Project;
  media: Media[];
  /** 25 Nov: "◆ Atur di layar" — handles that save a keyframe at the playhead for the selected clip. */
  kfMode?: boolean;
  onKeyframe?: (clipId: string, v: KfValues) => void;
  playhead: number;
  setPlayhead: (ms: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  onRatio: (r: CanvasRatio) => void;
  busy: boolean;
  /** X02: the selected clip (its text can be dragged), live style draft from the inspector. */
  selectedClipId?: string | null;
  onSelectClip?: (id: string) => void;
  /** R35c: draw a box on the picture (canvas fractions) — Lacak objek. */
  boxPick?: ((b: { x: number; y: number; w: number; h: number }) => void) | null;
  styleDraft?: { clip_id: string; style: Partial<TextStyle> } | null;
  onMoveText?: (id: string, x: number, y: number) => void;
  /** X06: Brand Kit (logo URL) and the per-project logo switch. */
  brand?: LoadedBrand | null;
  onBrandLogo?: (on: boolean) => void;
  /** R26: live overlay spec from the inspector, and dragging the selected overlay (one edit on drop). */
  overlayDraft?: { clip_id: string; overlay: Overlay } | null;
  onMoveOverlay?: (id: string, dx: number, dy: number) => void;
}) {
  const ratio: CanvasRatio = project.timeline.canvas?.ratio ?? '9:16';
  const [safe, setSafe] = useState(true);
  const [muted, setMuted] = useState(false);
  // 25 Nov (owner: player bar baru): preview speed, loop, volume and "Ringan" (lighter preview).
  // Preview only — the render never changes. Remembered per browser (try/catch: storage may be off).
  const remembered = <T,>(k: string, d: T): T => {
    try {
      const v = localStorage.getItem(`ms.player.${k}`);
      return v === null ? d : (JSON.parse(v) as T);
    } catch {
      return d;
    }
  };
  const [speed, setSpeed] = useState<number>(() => remembered('speed', 1));
  const [loop, setLoop] = useState<'off' | 'semua' | 'klip'>(() => remembered('loop', 'off'));
  const [volume, setVolume] = useState<number>(() => remembered('volume', 1));
  const [ringan, setRingan] = useState<boolean>(() => remembered('ringan', false));
  useEffect(() => {
    try {
      localStorage.setItem('ms.player.speed', JSON.stringify(speed));
      localStorage.setItem('ms.player.loop', JSON.stringify(loop));
      localStorage.setItem('ms.player.volume', JSON.stringify(volume));
      localStorage.setItem('ms.player.ringan', JSON.stringify(ringan));
    } catch {
      /* storage off: settings last for this page only */
    }
  }, [speed, loop, volume, ringan]);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const loopRef = useRef<{ mode: typeof loop; from: number; to: number }>({ mode: 'off', from: 0, to: 0 });
  const [problem, setProblem] = useState<string | null>(null);
  /**
   * Keluhan owner 27 Nov ("timeline banyak blank, suara/gambar hilang, render lancar"): one <video>
   * had to load a new file at every cut between sources (a Batch variant cuts between ~6 files).
   * Now a small pool: the playing clip's element is shown, the NEXT clip's source is already loaded
   * and seeked in a hidden element, so a cut is a swap. `videoRef` = the element on screen.
   */
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const poolEls = useRef<(HTMLVideoElement | null)[]>(Array<HTMLVideoElement | null>(POOL).fill(null));
  const poolKey = useRef<(string | null)[]>(Array<string | null>(POOL).fill(null));
  const poolAt = useRef<number[]>(Array<number>(POOL).fill(0));
  const activeSlot = useRef(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  /** U3: sound effects play on their own element, over music/voice. */
  const sfxRef = useRef<HTMLAudioElement>(null);
  /** Keluhan tim: two SFX can overlap (the render mixes them all) — a second element for the overlap. */
  const sfx2Ref = useRef<HTMLAudioElement>(null);
  /** 25 Nov (＋ SFX di timeline): up to 4 overlapping sounds in the preview (the render mixes all). */
  const sfx3Ref = useRef<HTMLAudioElement>(null);
  const sfx4Ref = useRef<HTMLAudioElement>(null);
  const musicRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasPx, setCanvasPx] = useState({ w: 360, h: 640 });
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) setCanvasPx({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const urls = useRef(new Map<string, { url: string; expires_at: number }>());
  const clock = useRef<{ wall: number; base: number } | null>(null);

  const tracks = project.timeline.tracks;
  const clipsOf = (kind: string) => tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);
  const end = contentEnd(tracks); // R26: whole-video overlays follow the video, as in the render
  // Des 2026 (lag): while playing, the picture follows a LOCAL clock (this component re-renders every
  // frame); the editor's playhead (timeline line, panels) is published at most every PLAYHEAD_PUBLISH_MS,
  // so the whole editor no longer re-renders 60× per second. Paused: the editor's playhead rules.
  const [liveT, setLiveT] = useState<number | null>(null);
  const liveRef = useRef<number | null>(null);
  const t = playing && liveT !== null ? liveT : playhead;
  {
    const sc = loop === 'klip' && selectedClipId ? tracks.flatMap((x) => x.clips).find((c) => c.clip_id === selectedClipId) : null;
    loopRef.current = loop === 'semua' ? { mode: 'semua', from: 0, to: end } : sc ? { mode: 'klip', from: sc.start_ms, to: sc.end_ms } : { mode: 'off', from: 0, to: 0 };
  }
  const visual = clipAt(clipsOf('broll'), t) ?? clipAt(clipsOf('video'), t);
  // 25 Nov (keluhan "keyframe/zoom masih kasar" di preview): the clock below follows wall time while
  // <video> plays natively, so the transform could drift up to the 0.3 s re-seek tolerance from the
  // picture (then jump). The tick reads the playing clip through this ref and pulls the clock gently
  // toward the video's own time, so motion stays glued to the frames.
  const visualRef = useRef(visual);
  visualRef.current = visual;
  // The visual clip that comes after this one (b-roll over video, as in `visual`), or the first one
  // starting within 3 s of a gap: its source is made ready in a hidden pool element.
  const visualAt = (ms: number) => clipAt(clipsOf('broll'), ms) ?? clipAt(clipsOf('video'), ms);
  // Des 2026: the clips an element may have shown (sync looks up the one it showed last).
  const visualById = useRef(new Map<string, Clip>());
  visualById.current = new Map([...clipsOf('video'), ...clipsOf('broll')].map((c) => [c.clip_id, c]));
  const nextFrom = visual ? visual.end_ms : t;
  const nextVisual =
    visualAt(nextFrom) ??
    [...clipsOf('broll'), ...clipsOf('video')].filter((c) => c.media && c.start_ms >= nextFrom && c.start_ms - nextFrom < 3000).sort((a, b) => a.start_ms - b.start_ms)[0] ??
    null;
  // Des 2026: a jump cut inside one file gets its own element (pre-seeked), see poolKeyFor.
  const curKey = poolKeyFor(visual, visualAt);
  const nextKey = poolKeyFor(nextVisual, visualAt);
  const pickSlot = (key: string): number => {
    const have = poolKey.current.indexOf(key);
    if (have >= 0) return have;
    let best = -1;
    for (let i = 0; i < POOL; i++) {
      const k = poolKey.current[i];
      if (k !== null && k !== undefined && (k === curKey || k === nextKey)) continue;
      if (best < 0 || poolAt.current[i]! < poolAt.current[best]!) best = i;
    }
    if (best < 0) best = (activeSlot.current + 1) % POOL;
    poolKey.current[best] = key;
    return best;
  };
  if (curKey) {
    activeSlot.current = pickSlot(curKey);
    poolAt.current[activeSlot.current] = performance.now();
  }
  const active = activeSlot.current;
  const nextSlot = nextKey && nextKey !== curKey ? pickSlot(nextKey) : -1;
  // Before any passive effect (sync, clock): the element on screen is the active slot; the others
  // stay paused and silent.
  useLayoutEffect(() => {
    videoRef.current = poolEls.current[active] ?? null;
    poolEls.current.forEach((el, i) => {
      if (!el) return;
      if (i !== active) {
        if (!el.paused) el.pause();
        el.muted = true;
      } else el.muted = muted;
    });
  });
  const audio = clipAt(clipsOf('audio'), t);
  // Each SFX clip keeps one element (greedy by start time), so an overlap never restarts a sound.
  const sfxSlot = new Map<string, number>();
  {
    const ends = [-Infinity, -Infinity, -Infinity, -Infinity];
    for (const c of [...clipsOf('sfx')].sort((a, b) => a.start_ms - b.start_ms)) {
      const k = ends.findIndex((e) => e <= c.start_ms);
      if (k < 0) continue;
      sfxSlot.set(c.clip_id, k);
      ends[k] = c.end_ms;
    }
  }
  const sfxIn = (k: number) => clipsOf('sfx').filter((c) => sfxSlot.get(c.clip_id) === k);
  const sfx = clipAt(clipsOf('sfx').filter((c) => sfxSlot.get(c.clip_id) === 0), t);
  const sfx2 = clipAt(clipsOf('sfx').filter((c) => sfxSlot.get(c.clip_id) === 1), t);
  const sfx3 = clipAt(clipsOf('sfx').filter((c) => sfxSlot.get(c.clip_id) === 2), t);
  const sfx4 = clipAt(clipsOf('sfx').filter((c) => sfxSlot.get(c.clip_id) === 3), t);
  const music = clipAt(clipsOf('music'), t);
  // U3c: zoom effect covering the playhead (same curve + anchor as the render's perspective window).
  const fx = clipsOf('effects').find((c) => c.effect && t >= c.start_ms && t < c.end_ms);
  const zoom = fx?.effect ? zoomAt(fx.effect, t - fx.start_ms, fx.end_ms - fx.start_ms) : 1;
  const texts = clipsOf('text').filter((c) => t >= c.start_ms && t < c.end_ms);
  const subs = clipsOf('subtitle').filter((c) => t >= c.start_ms && t < c.end_ms);
  // R38a: register every Aset font the texts use (once per page; text re-flows when it arrives).
  const asetFontIds = [...new Set([...clipsOf('text'), ...clipsOf('subtitle')].flatMap((c) => { const r = fontRef(c.style?.font ?? (styleDraft?.clip_id === c.clip_id ? styleDraft.style.font : undefined)); return r ? [r.version_id] : []; }))].join(',');
  useEffect(() => {
    for (const v of asetFontIds.split(',').filter(Boolean)) void ensureAsetFont(api, v);
  }, [api, asetFontIds]);
  const versionOf = (c: Clip | null) => (c?.media ? media.flatMap((m) => m.versions).find((v) => v.version_id === c.media!.version_id) : undefined);

  /** R23f: the visual clip is stabilised but its copy is not ready: look again every few seconds. */
  const stabilWaiting = useRef(false);
  /** Bumped when a layer's stream link failed (expired): re-sync with a fresh link. */
  const [retry, setRetry] = useState(0);
  const urlFor = useCallback(
    async (versionId: string, stabil?: string) => {
      const key = stabil ? `${versionId}@${stabil}` : versionId;
      const hit = urls.current.get(key);
      if (hit && hit.expires_at - Date.now() > 60_000) return hit.url;
      const fresh = await api.streamUrl(versionId, stabil ? { stabil } : {});
      // R23f: the stabilised copy may not exist yet → the original plays; ask again in a few seconds.
      const notYet = !!stabil && fresh.stabil !== stabil;
      stabilWaiting.current = notYet;
      urls.current.set(key, notYet ? { ...fresh, expires_at: Math.min(fresh.expires_at, Date.now() + 61_000) } : fresh);
      return fresh.url;
    },
    [api],
  );

  /** Bring one media element in line with the timeline at time `at`. */
  const sync = useCallback(
    async (el: HTMLMediaElement | null, clip: Clip | null, at: number, isPlaying: boolean, layer: Layer, upcoming: Clip | null = null): Promise<void> => {
      if (!el) return;
      // 27 Nov: nothing on this layer now, but a clip starts soon (an SFX, the next voice line):
      // load and seek it already, paused, so it sounds on time instead of loading late.
      if (!clip?.media && upcoming?.media && upcoming.start_ms >= at && upcoming.start_ms - at < 8000) {
        if (!el.paused) el.pause();
        return sync(el, upcoming, upcoming.start_ms, false, layer);
      }
      if (!clip?.media) {
        if (!el.paused) el.pause();
        delete el.dataset.clip;
        if (el.dataset.vid) {
          el.removeAttribute('src');
          el.dataset.vid = '';
          el.load();
        }
        return;
      }
      // R23f: a stabilised clip plays its stabilised copy (once made).
      const stabil = layer === 'visual' ? clip.stabil : undefined;
      const vid = stabil ? `${clip.media.version_id}@${stabil}` : clip.media.version_id;
      const cached = urls.current.get(vid);
      if (el.dataset.vid !== vid || (stabil && cached && cached.expires_at - Date.now() < 60_000)) {
        el.dataset.vid = vid;
        try {
          const before = el.currentSrc;
          const next = await urlFor(clip.media.version_id, stabil);
          if (next !== before || !el.src) el.src = next;
          setProblem(null);
        } catch {
          setProblem(`Media ${layer === 'visual' ? 'video' : 'audio'} tidak bisa diputar (ada di Trash atau berubah).`);
          return;
        }
      }
      const want = sourceSeconds(clip, at);
      // R23a: speed = playback rate (pitch kept, like atempo); a reversed or frozen clip is not played
      // but stepped: the element stays paused and is seeked to the right frame on every tick.
      const stepped = layer === 'visual' && (!!clip.reverse || !!clip.freeze);
      const rate = (clip.speed ?? 1) * speedRef.current;
      if (!stepped && el.playbackRate !== rate) el.playbackRate = rate;
      // Des 2026: an element switching to a clip that cuts away from what it played seeks exactly
      // (a 100 ms jump cut used to hide inside the 0.3 s tolerance and stall / skip).
      let cut = false;
      if (layer === 'visual' && el.dataset.clip !== clip.clip_id) {
        cut = isCut(el.dataset.clip ? visualById.current.get(el.dataset.clip) : null, clip, at);
        el.dataset.clip = clip.clip_id;
        el.dataset.since = String(performance.now());
      }
      const tolerance = seekTolerance({ playing: isPlaying, stepped, rate, cut });
      // Before metadata the element cannot seek; the next sync (every frame while playing, or on
      // the next playhead change) corrects it once it is ready.
      if (el.readyState < 1) el.addEventListener('loadedmetadata', () => (el.currentTime = want), { once: true });
      else if (Math.abs(el.currentTime - want) > tolerance) el.currentTime = want;
      if (isPlaying && !stepped && el.paused) el.play().catch(() => undefined);
      if ((!isPlaying || stepped) && !el.paused) el.pause();
    },
    [urlFor],
  );

  useEffect(() => {
    if (!visual?.stabil) return;
    const t = setInterval(() => stabilWaiting.current && setRetry((n) => n + 1), 4000);
    return () => clearInterval(t);
  }, [visual?.stabil, visual?.clip_id]);
  // Paused: seek every layer exactly to the playhead. Playing: the clock loop below drives sync.
  useEffect(() => {
    void sync(videoRef.current, visual, t, playing, 'visual');
    void sync(audioRef.current, audio, t, playing, 'audio', nextOf(clipsOf('audio'), t));
    void sync(sfxRef.current, sfx, t, playing, 'audio', nextOf(sfxIn(0), t));
    void sync(sfx2Ref.current, sfx2, t, playing, 'audio', nextOf(sfxIn(1), t));
    void sync(sfx3Ref.current, sfx3, t, playing, 'audio', nextOf(sfxIn(2), t));
    void sync(sfx4Ref.current, sfx4, t, playing, 'audio', nextOf(sfxIn(3), t));
    void sync(musicRef.current, music, t, playing, 'audio', nextOf(clipsOf('music'), t));
  }, [visual, audio, sfx, sfx2, sfx3, sfx4, music, t, playing, sync, retry, active]);
  // The next visual clip's source waits loaded and seeked in its hidden element.
  const nextVisualId = nextVisual?.clip_id;
  useEffect(() => {
    if (nextSlot < 0 || nextSlot === active || !nextVisual) return;
    void sync(poolEls.current[nextSlot] ?? null, nextVisual, Math.max(nextVisual.start_ms, nextFrom), false, 'visual');
  }, [nextVisualId, nextSlot, active, retry]);

  useEffect(() => {
    if (!playing) {
      // Des 2026: hand the exact stop position to the editor (the last publish may be up to
      // PLAYHEAD_PUBLISH_MS old) — unless the editor already moved the playhead itself (a seek).
      if (liveRef.current !== null && lastTick.current !== null && Math.abs(playhead - lastTick.current) <= 1) setPlayhead(Math.round(liveRef.current));
      clock.current = null;
      lastTick.current = null;
      liveRef.current = null;
      setLiveT(null);
      return;
    }
    clock.current = { wall: performance.now(), base: playhead >= end ? loopRef.current.from : playhead };
    liveRef.current = clock.current.base;
    setLiveT(clock.current.base);
    let raf = 0;
    let lastWall = performance.now();
    let lastPublish = -Infinity;
    let driftClip: string | null = null;
    const tick = () => {
      const c = clock.current;
      if (!c) return;
      // speed: advance by wall time × speed since the last frame (speed may change while playing)
      const w = performance.now();
      c.base += (w - lastWall) * (speedRef.current - 1);
      lastWall = w;
      let now = c.base + (w - c.wall);
      const el = videoRef.current;
      const vc = visualRef.current;
      // Des 2026: pull the clock toward the video only for the clip the element really shows, the same
      // clip as on the previous tick, once it has settled — and never back across the clip's start
      // (the old nudge dragged the clock back over a cut, so jump cuts stalled or repeated).
      const sameClip = !!vc && driftClip === vc.clip_id && el?.dataset.clip === vc.clip_id;
      driftClip = vc?.clip_id ?? null;
      if (el && vc?.media && sameClip && !el.paused && !el.seeking && el.readyState >= 2 && !vc.reverse && !vc.freeze) {
        const drift = ((el.currentTime - sourceSeconds(vc, now)) * 1000) / ((vc.speed ?? 1) * speedRef.current);
        const fixed = driftCorrect({ now, clipStart: vc.start_ms, clipEnd: vc.end_ms, sameClip, sinceMs: Math.min(w - Number(el.dataset.since ?? w), now - vc.start_ms), driftMs: drift });
        c.base += fixed - now;
        now = fixed;
      }
      const lp = loopRef.current;
      if (lp.mode !== 'off' && lp.to > lp.from && now >= lp.to) {
        // loop: back to the start of the range, keep playing
        c.base = lp.from;
        c.wall = performance.now();
        now = lp.from;
      } else if (now >= end) {
        liveRef.current = end;
        lastTick.current = end;
        setPlayhead(end);
        setPlaying(false);
        return;
      }
      liveRef.current = now;
      setLiveT(Math.round(now));
      if (w - lastPublish >= PLAYHEAD_PUBLISH_MS) {
        lastPublish = w;
        lastTick.current = Math.round(now);
        setPlayhead(lastTick.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  // Audit 14 Nov: a seek while playing (⏮, a comment's timecode, "Deteksi jeda" ▶) moves the clock
  // too — it used to be overwritten by the next frame.
  const lastTick = useRef<number | null>(null);
  useEffect(() => {
    const c = clock.current;
    if (!playing || !c || lastTick.current === null) return;
    if (Math.abs(playhead - lastTick.current) > 80) {
      clock.current = { wall: performance.now(), base: playhead };
      lastTick.current = playhead;
      liveRef.current = playhead;
      setLiveT(playhead);
    }
  }, [playhead, playing]);

  useEffect(() => {
    for (const el of [videoRef.current, audioRef.current, sfxRef.current, sfx2Ref.current, sfx3Ref.current, sfx4Ref.current, musicRef.current]) if (el) el.muted = muted;
  }, [muted]);
  // Audit 14 Nov: a stream link expires after 10 min; seeking into an unbuffered part then fails
  // silently. On a media error the layer forgets its link, so the next sync fetches a fresh one.
  useEffect(() => {
    const els = [...poolEls.current, audioRef.current, sfxRef.current, sfx2Ref.current, sfx3Ref.current, sfx4Ref.current, musicRef.current].filter((e): e is HTMLMediaElement => !!e);
    const onError = (e: Event) => {
      const el = e.currentTarget as HTMLMediaElement;
      const vid = el.dataset.vid;
      if (!vid) return;
      urls.current.delete(vid);
      el.dataset.vid = '';
      setRetry((n) => n + 1);
    };
    for (const el of els) el.addEventListener('error', onError);
    return () => {
      for (const el of els) el.removeEventListener('error', onError);
    };
  }, []);
  // X04: each layer plays at its clip's volume; a muted track is silent (same rule as render).
  // Malam 15 Nov: × the clip's fades (same curve as the render's volume filter).
  const gainOf = (c: Clip | null) => (!c ? 1 : tracks.find((tr) => tr.clips.some((x) => x.clip_id === c.clip_id))?.muted ? 0 : (c.volume ?? 1) * fadeGainAt(c, t - c.start_ms, c.end_ms - c.start_ms));
  // Malam 15 Nov: ducking — the music goes down while someone speaks (same ranges as the render).
  const musicTrack = tracks.find((tr) => tr.kind === 'music');
  const duck = musicTrack?.duck;
  const duckRanges = duck !== undefined ? speechRanges(project.timeline, (c) => !!versionOf(c as Clip)?.probe?.audio_codec) : [];
  // R23a: a reversed clip is silent in the preview (its backwards sound is in the render).
  const visualGain = visual?.reverse ? 0 : gainOf(visual);
  const audioGain = gainOf(audio);
  const sfxGain = gainOf(sfx);
  const sfx2Gain = gainOf(sfx2);
  const sfx3Gain = gainOf(sfx3);
  const sfx4Gain = gainOf(sfx4);
  const musicGain = Math.round(gainOf(music) * (duck !== undefined ? duckGainAt(duckRanges, duck ?? DEFAULT_DUCK, t) : 1) * 1000) / 1000;
  useEffect(() => {
    const v = (g: number) => Math.max(0, Math.min(1, g * volume));
    if (musicRef.current) musicRef.current.volume = v(musicGain);
    if (videoRef.current) videoRef.current.volume = v(visualGain);
    if (audioRef.current) audioRef.current.volume = v(audioGain);
    if (sfxRef.current) sfxRef.current.volume = v(sfxGain);
    if (sfx2Ref.current) sfx2Ref.current.volume = v(sfx2Gain);
    if (sfx3Ref.current) sfx3Ref.current.volume = v(sfx3Gain);
    if (sfx4Ref.current) sfx4Ref.current.volume = v(sfx4Gain);
  }, [visualGain, audioGain, sfxGain, sfx2Gain, sfx3Gain, sfx4Gain, musicGain, volume, active]);
  // R23b: EQ + "Perjelas suara" of each playing clip (Web Audio, same numbers as the render).
  const fxKey = [visual, audio, sfx, sfx2, sfx3, sfx4, music].map((c) => (c ? `${c.clip_id}:${JSON.stringify(c.eq ?? null)}:${c.voice ? 1 : 0}` : '-')).join('|');
  useEffect(() => {
    applyAudioFx(videoRef.current, visual);
    applyAudioFx(audioRef.current, audio);
    applyAudioFx(sfxRef.current, sfx);
    applyAudioFx(sfx2Ref.current, sfx2);
    applyAudioFx(sfx3Ref.current, sfx3);
    applyAudioFx(sfx4Ref.current, sfx4);
    applyAudioFx(musicRef.current, music);
  }, [fxKey]);

  const v = versionOf(visual);
  // U3d: crop + blurred areas of the visual clip (same geometry as the render).
  const srcSize = v?.probe?.width && v.probe.height ? { w: v.probe.width, h: v.probe.height } : null;
  const crop = visual?.crop;
  const srcNow = visual ? sourceAt(visual, t - visual.start_ms) : 0;
  const blurs = srcSize ? blurAt(visual?.blur, srcNow) : [];
  // Malam 15 Nov: colour look (+ Brand Kit default), fit and the incoming transition of the picture.
  const lk = visual ? effectiveLook(visual, brand?.kit.filter_bawaan ?? null) : null;
  const look = lk ? lookCss(lk.adjust, lk.mono, lk.tone) : null;
  // R38b(2): colour LUT (clip > Brand default) as an SVG colour matrix after the look (render: lut3d).
  const lutRef = visual?.media ? effectiveLut(visual, brand?.kit.lut_bawaan ?? null) : null;
  const lutVals = useLutValues(api, lutRef?.version_id);
  // "Ringan": no LUT colour matrix (an SVG filter re-run on every frame), no blur boxes, no grain.
  const css = look && lutVals && !ringan ? { ...look, filter: `${look.filter} url(#lutPreview)`.trim() } : look;
  const fit = visual?.fit;
  // Des 2026 (ronde 2): the transitions exactly as the render makes them (same core code: per visual
  // segment, render fps, back-to-back transitions, spare-source limit); none → hard cut.
  const spans = useMemo(() => {
    const probeOf = new Map(media.flatMap((m) => m.versions).map((ver) => [ver.version_id, ver.probe]));
    const probe = (x: Clip) => (x.media ? probeOf.get(x.media.version_id) : undefined);
    return previewTransitions(project.timeline, (x) => probe(x)?.duration_ms, (x) => {
      const p = probe(x);
      return p ? !!p.video_codec : !!x.media;
    });
  }, [project.timeline, media]);
  const tr = visual ? transitionAt(spans, t) : null;
  const trans: ReturnType<typeof transitionCss> | null = tr ? transitionCss(tr.type, tr.p) : null;
  // Malam 15 Nov: keyframes of the visual clip (same curve as the render).
  const kf = visual?.keyframes?.length ? keyframeCss(keyframeAt(visual.keyframes, t - visual.start_ms)) : {};
  const bgRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // "Pas + latar blur": a blurred, filled copy of the current frame behind the picture.
    const cv = bgRef.current;
    const el = videoRef.current;
    if (!cv || !el || fit !== 'blur') return;
    const rot = visual?.rotate;
    const flipH = !!visual?.flip_h;
    const flipV = !!visual?.flip_v;
    const draw = () => {
      const ctx = cv.getContext('2d');
      if (!ctx || !el.videoWidth) return;
      cv.width = 90;
      cv.height = Math.round((90 * canvasPx.h) / Math.max(1, canvasPx.w));
      const swap = rot === 90 || rot === 270;
      const [vw, vh] = swap ? [el.videoHeight, el.videoWidth] : [el.videoWidth, el.videoHeight];
      const k = Math.max(cv.width / vw, cv.height / vh);
      ctx.filter = `blur(3px) brightness(0.94)`;
      ctx.save();
      ctx.translate(cv.width / 2, cv.height / 2);
      ctx.rotate(((rot ?? 0) * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
      ctx.drawImage(el, (-el.videoWidth * k) / 2, (-el.videoHeight * k) / 2, el.videoWidth * k, el.videoHeight * k);
      ctx.restore();
    };
    draw();
    el.addEventListener('seeked', draw);
    el.addEventListener('loadeddata', draw);
    return () => {
      el.removeEventListener('seeked', draw);
      el.removeEventListener('loadeddata', draw);
    };
  });
  // R23a: rotation / flips are the innermost transform; for 90°/270° the element box swaps width
  // and height first, so "contain" fits the turned picture into the canvas like the render.
  const orient = visual?.media ? orientCss(visual) : { transform: '', swap: false };
  const swapBox = orient.swap ? { width: `${canvasPx.h}px`, height: `${canvasPx.w}px`, left: `${(canvasPx.w - canvasPx.h) / 2}px`, top: `${(canvasPx.h - canvasPx.w) / 2}px`, right: 'auto', bottom: 'auto' } : {};
  const zoomStyle = zoom !== 1 && fx?.effect ? { transform: `scale(${zoom})`, transformOrigin: `${fx.effect.x * 100}% ${fx.effect.y * 100}%` } : {};
  const cropStyle = crop ? ({ objectViewBox: `inset(${crop.y * 100}% ${(1 - crop.x - crop.w) * 100}% ${(1 - crop.y - crop.h) * 100}% ${crop.x * 100}%)` } as Record<string, string>) : {};
  // preview=false only while the light (h264) copy of a video the browser cannot decode is not made yet;
  // once it is, the server says preview=true and the stream link serves that copy (render keeps the original).
  const unsupported = v && v.preview === false ? `Video ${v.probe?.video_codec ?? '?'}${v.probe?.pix_fmt ? ` ${v.probe.pix_fmt}` : ''} belum bisa diputar browser — pratinjau ringan sedang dibuat… (render tetap dari file asli)` : null;
  // R25b(2): the light copy just became ready — drop the cached link to the original and load the copy
  // (no page reload). Adapted from Hanagaki's hotfix/pratinjau-hevc.
  const wasUnsupported = useRef(false);
  useEffect(() => {
    if (unsupported) {
      wasUnsupported.current = true;
      return;
    }
    if (!wasUnsupported.current) return;
    wasUnsupported.current = false;
    urls.current.clear();
    for (const el of poolEls.current) if (el) el.dataset.vid = '';
    poolKey.current.fill(null);
    setRetry((r) => r + 1);
  }, [unsupported]);
  const [st, sr, sb, sl] = safeInsets(ratio);

  return (
    <>
      <div className="editorHeader">
        <span>
          PRATINJAU{' '}
          <select className="smallbtn" aria-label="Rasio canvas" value={ratio} disabled={busy} onChange={(e) => onRatio(e.target.value as CanvasRatio)}>
            {CANVAS_RATIOS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </span>
        <span className="row" style={{ gap: 12 }}>
          {onBrandLogo && (
            <label className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }} title={brand?.kit.logo ? 'Tampilkan logo Brand Kit di pratinjau & render' : 'Belum ada logo di Brand Kit'}>
              <input type="checkbox" aria-label="Logo brand" checked={!!project.timeline.brand_logo} disabled={busy || (!brand?.kit.logo && !project.timeline.brand_logo)} onChange={(e) => onBrandLogo(e.target.checked)} /> Logo
            </label>
          )}
          <label className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} /> Area aman
          </label>
        </span>
      </div>
      <div className="canvasArea">
        <div className="canvas live" ref={canvasRef} style={{ aspectRatio: aspectCss(ratio) }} aria-label="Area pratinjau">
          {lutVals && (
            <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
              <filter id="lutPreview" colorInterpolationFilters="sRGB">
                <feColorMatrix type="matrix" values={lutVals} />
              </filter>
            </svg>
          )}
          {fit === 'blur' && visual?.media && <canvas ref={bgRef} className="fitBlurBg" aria-hidden="true" style={{ ...(css?.filter ? { filter: `blur(12px) ${css.filter}` } : {}), ...(kf.transform ? { transform: `${kf.transform} scale(1.08)` } : {}), ...(kf.opacity !== undefined ? { opacity: kf.opacity } : {}) }} />}
          {Array.from({ length: POOL }, (_, i) =>
            i === active ? (
            <video
              key={i}
              ref={(el) => {
                poolEls.current[i] = el;
              }}
            playsInline
            preload="auto"
            aria-label="Video pratinjau"
            data-zoom={zoom.toFixed(3)}
            data-crop={crop ? `${crop.x},${crop.y},${crop.w},${crop.h}` : undefined}
            className={visual?.media && !unsupported ? '' : 'off'}
            data-look={visual?.look ?? brand?.kit.filter_bawaan ?? undefined}
            data-fit={fit ?? undefined}
            data-lut={lutVals ? lutRef?.version_id : undefined}
            style={{
              ...zoomStyle,
              ...cropStyle,
              ...(css?.filter || trans?.blur || trans?.glitch ? { filter: `${css?.filter ?? ''}${trans?.blur ? ` blur(${trans.blur.toFixed(1)}px)` : ''}${trans?.glitch ? ` hue-rotate(${Math.round(trans.glitch * 90)}deg) saturate(${(1 + trans.glitch).toFixed(2)})` : ''}`.trim() } : {}),
              ...(fit === 'isi' ? { objectFit: 'cover' as const } : {}),
              ...(fit === 'blur' ? { background: 'transparent' } : fit === 'warna' && visual?.fit_color ? { background: visual.fit_color } : {}),
              ...(trans?.opacity !== undefined || kf.opacity !== undefined ? { opacity: (trans?.opacity ?? 1) * (kf.opacity ?? 1) } : {}),
              ...(trans?.clipPath ? { clipPath: trans.clipPath } : {}),
              ...(trans?.transform || kf.transform || orient.transform ? { transform: `${trans?.transform ?? ''} ${'transform' in zoomStyle ? zoomStyle.transform : ''} ${kf.transform ?? ''} ${orient.transform}`.trim() } : {}),
              ...swapBox,
            }}
            data-orient={orient.transform || undefined}
            data-rate={visual?.speed ?? undefined}
          />
            ) : (
              <video
                key={i}
                ref={(el) => {
                  poolEls.current[i] = el;
                }}
                playsInline
                preload="auto"
                aria-hidden="true"
                aria-label="Video berikutnya (disiapkan)"
                className="off"
                data-siap={poolKey.current[i] ?? undefined}
              />
            ),
          )}
          {css && css.warmth !== 0 && visual?.media && <div className="lookWash" aria-hidden="true" data-warmth={css.warmth.toFixed(2)} style={{ background: css.warmth > 0 ? '#ff9a3c' : '#3c8cff', opacity: Math.abs(css.warmth) * 0.28 }} />}
          {css && css.vignette > 0 && visual?.media && <div className="lookVignette" aria-hidden="true" style={{ background: `radial-gradient(ellipse at center, transparent ${Math.round(70 - css.vignette * 50)}%, rgba(0,0,0,${(css.vignette * 0.9).toFixed(2)}) 100%)` }} />}
          {!ringan && css && css.grain > 0 && visual?.media && <div className="lookGrain" aria-hidden="true" data-grain={css.grain} style={{ opacity: Math.min(0.35, css.grain / 40) }} />}
          {trans?.flash !== undefined && trans.flash > 0 && <div className="transFlash" aria-hidden="true" style={{ opacity: trans.flash }} />}
          {trans?.black !== undefined && trans.black > 0 && <div className="transBlack" aria-hidden="true" style={{ opacity: trans.black }} />}
          {!ringan && blurs.length > 0 && srcSize && (
            <div className="blurLayer" style={zoomStyle} aria-hidden="true">
              {blurs.map((b, i) => {
                const r = placeOnCanvas(srcSize, crop, canvasPx, b, fit === 'isi');
                const px = `${(b.radius * Math.min(canvasPx.w, canvasPx.h)) / 1080}px`;
                return <div key={i} className="blurBox" data-blur={i} style={{ left: r.left, top: r.top, width: r.width, height: r.height, backdropFilter: `blur(${px})`, WebkitBackdropFilter: `blur(${px})` }} />;
              })}
            </div>
          )}
          <audio ref={audioRef} preload="auto" />
          <audio ref={sfxRef} preload="auto" data-layer="sfx" />
          <audio ref={sfx2Ref} preload="auto" data-layer="sfx2" />
          <audio ref={sfx3Ref} preload="auto" data-layer="sfx3" />
          <audio ref={sfx4Ref} preload="auto" data-layer="sfx4" />
          <audio ref={musicRef} preload="auto" data-layer="music" />
          {!visual && <div className="emptyFrame">{end === 0 ? 'Tambahkan media ke linimasa' : 'Tidak ada video di titik ini'}</div>}
          {(unsupported || problem) && <div className="emptyFrame warnFrame">{unsupported ?? problem}</div>}
          {[...texts.map((c) => ['text', c] as const), ...subs.map((c) => ['subtitle', c] as const)].map(([kind, c]) => (
            <TextOverlay
              key={c.clip_id}
              clip={c}
              kind={kind}
              ratio={ratio}
              canvas={canvasPx}
              draft={styleDraft?.clip_id === c.clip_id ? styleDraft.style : null}
              selected={selectedClipId === c.clip_id}
              {...(onSelectClip ? { onSelect: () => onSelectClip(c.clip_id) } : {})}
              {...(onMoveText && !busy ? { onMove: (x: number, y: number) => onMoveText(c.clip_id, x, y) } : {})}
              time={t}
              kf={c.keyframes?.length ? keyframeAt(c.keyframes, t - c.start_ms) : null}
            />
          ))}
          {[...clipsOf('text'), ...clipsOf('subtitle')].filter((c) => c.depan && c.text?.trim()).map((c) => (
            <DepanLayer key={`depan-${c.clip_id}`} api={api} clip={c} time={t} playing={playing} />
          ))}
          <OverlayLayer
            api={api}
            clips={clipsOf('overlay')}
            media={media}
            time={t}
            total={end}
            canvas={canvasPx}
            selectedId={selectedClipId}
            draft={overlayDraft}
            {...(onSelectClip ? { onSelect: onSelectClip } : {})}
            {...(onMoveOverlay && !busy ? { onMove: onMoveOverlay } : {})}
          />
          {kfMode && onKeyframe && !busy && !playing && (() => {
            if (visual && visual.clip_id === selectedClipId)
              return <KeyframeHandles key={visual.clip_id} values={keyframeAt(visual.keyframes, t - visual.start_ms)} anchor={{ x: 0.5, y: 0.5 }} size={{ w: 1, h: 1 }} onCommit={(v) => onKeyframe(visual.clip_id, v)} />;
            const tc = [...texts.map((c) => ['text', c] as const), ...subs.map((c) => ['subtitle', c] as const)].find(([, c]) => c.clip_id === selectedClipId);
            if (!tc) return null;
            const [kind, c] = tc;
            const s = effectiveStyle(kind, c.style);
            return <KeyframeHandles key={c.clip_id} values={keyframeAt(c.keyframes, t - c.start_ms)} anchor={{ x: s.x, y: s.y }} size={{ w: 0.5, h: 0.12 }} onCommit={(v) => onKeyframe(c.clip_id, v)} />;
          })()}
          {project.timeline.brand_logo && brand?.kit.logo && brand.logoUrl && (
            <img
              className="brandLogo"
              data-corner={brand.kit.logo.corner}
              src={brand.logoUrl}
              alt="Logo brand"
              style={{
                width: `${brand.kit.logo.size}%`,
                opacity: brand.kit.logo.opacity,
                [brand.kit.logo.corner.startsWith('t') ? 'top' : 'bottom']: `${Math.min(canvasPx.w, canvasPx.h) * 0.04}px`,
                [brand.kit.logo.corner.endsWith('l') ? 'left' : 'right']: `${Math.min(canvasPx.w, canvasPx.h) * 0.04}px`,
              }}
            />
          )}
          {boxPick && <BoxPicker onBox={boxPick} />}
          {safe && <div className="safeArea" style={{ top: `${st}%`, right: `${sr}%`, bottom: `${sb}%`, left: `${sl}%` }} aria-hidden="true" />}
          <span className="canvasTag">● PREVIEW</span>
        </div>
      </div>
      <PlayerBar
        t={t}
        end={end}
        playing={playing}
        onPlay={() => (resumeAudioFx(), setPlaying(!playing))}
        onSeek={(ms) => setPlayhead(Math.max(0, Math.min(end, ms)))}
        muted={muted}
        setMuted={setMuted}
        volume={volume}
        setVolume={setVolume}
        speed={speed}
        setSpeed={setSpeed}
        loop={loop}
        setLoop={setLoop}
        loopClip={selectedClipId ? (project.timeline.tracks.flatMap((x) => x.clips).find((c) => c.clip_id === selectedClipId) ?? null) : null}
        ringan={ringan}
        setRingan={setRingan}
      />
    </>
  );
}

/** R35c: drag a box over the picture; released → the box in canvas fractions. */
function BoxPicker({ onBox }: { onBox: (b: { x: number; y: number; w: number; h: number }) => void }) {
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const rel = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const b = box ? { x: Math.min(box.x0, box.x1), y: Math.min(box.y0, box.y1), w: Math.abs(box.x1 - box.x0), h: Math.abs(box.y1 - box.y0) } : null;
  return (
    <div
      className="boxPicker"
      role="application"
      aria-label="Gambar kotak objek"
      onPointerDown={(e) => {
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        const p = rel(e);
        setBox({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      }}
      onPointerMove={(e) => box && setBox({ ...box, x1: rel(e).x, y1: rel(e).y })}
      onPointerUp={() => {
        if (b && b.w > 0.02 && b.h > 0.02) onBox(b);
        setBox(null);
      }}
    >
      <span className="boxPickerHint">Seret kotak di sekitar objek yang mau dilacak</span>
      {b && <div className="boxPickerRect" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />}
    </div>
  );
}
