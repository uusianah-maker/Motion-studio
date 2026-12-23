import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { motionSummary, perluGerakHalus, readMotion } from '../src/storage/clipMotion.js';
import { DEFAULT_RENDER, buildRenderPlan, listOutputs, renderProject } from '../src/storage/render.js';
import { StorageService } from '../src/storage/service.js';
import { type Timeline, applyOps, validateOps } from '../src/storage/timeline.js';
import { createProject } from '../src/storage/workspace.js';
import { fixtureWorkspace } from './fixtures.js';

/** Owner 23 Des: "fitur slowmotion di editing, tambahkan optical flow agar lebih smooth". */
const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const hasFfmpeg = (() => {
  try {
    execFileSync(FFMPEG, ['-version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
})();
let n = 0;
const ids = () => `c_${++n}`;
const V = { media_id: 'm_1', version_id: 'v_1' };
const build = (ops: unknown[], from: Timeline = { tracks: [] }) => applyOps(from, validateOps(ops), ids, () => 8000);
const first = (t: Timeline) => t.tracks[0]!.clips[0]!;
const plan = (extra: Record<string, unknown>, fps: number | null = 30) =>
  buildRenderPlan(
    build([{ op: 'add_clip', track_kind: 'video', media: V, start_ms: 0, duration_ms: 1000, in_ms: 1000, ...extra }]),
    new Map([['v_1', { path: 'C:/a.mp4', probe: { duration_ms: 8000, width: 1920, height: 1080, video_codec: 'h264', audio_codec: 'aac', fps } }]]),
    { ...DEFAULT_RENDER, short_side: 180 },
    null,
  );

describe('gerak lambat halus: aturan', () => {
  it('only acts on slowed clips whose source has too few frames', () => {
    expect(perluGerakHalus({ speed: 0.5, gerak_halus: true }, 30, 30)).toBe(true);
    expect(perluGerakHalus({ speed: 0.5, gerak_halus: true }, null, 30)).toBe(true);
    expect(perluGerakHalus({ speed: 0.5, gerak_halus: true }, 59.94, 30)).toBe(false);
    expect(perluGerakHalus({ speed: 0.25, gerak_halus: true }, 60, 30)).toBe(true);
    expect(perluGerakHalus({ speed: 0.5 }, 30, 30)).toBe(false);
    expect(perluGerakHalus({ speed: 2, gerak_halus: true }, 30, 30)).toBe(false);
    expect(perluGerakHalus({ gerak_halus: true }, 24, 30)).toBe(false);
  });
  it('set_motion turns it on and off, survives a split, refused on sound and frozen clips', () => {
    let t = build([{ op: 'add_clip', track_kind: 'video', media: V, start_ms: 0, duration_ms: 1000 }]);
    const id = first(t).clip_id;
    t = build([{ op: 'set_motion', clip_id: id, speed: 0.5, gerak_halus: true }], t);
    expect(first(t)).toMatchObject({ speed: 0.5, gerak_halus: true, end_ms: 2000 });
    const cut = build([{ op: 'split_clip', clip_id: id, at_ms: 1000 }], t);
    expect(cut.tracks[0]!.clips.map((c) => c.gerak_halus)).toEqual([true, true]);
    expect('gerak_halus' in first(build([{ op: 'set_motion', clip_id: id, gerak_halus: false }], t))).toBe(false);
    expect(motionSummary({ speed: 0.5, gerak_halus: true })).toBe('0,5× · gerak halus');
    expect(() => validateOps([{ op: 'set_motion', clip_id: id, gerak_halus: 'ya' }])).toThrow();
    expect(() => readMotion({ gerak_halus: true }, 'x', false, true)).toThrow();
    const snd = build([{ op: 'add_clip', track_kind: 'audio', media: V, start_ms: 0, duration_ms: 1000 }]);
    expect(() => build([{ op: 'set_motion', clip_id: first(snd).clip_id, gerak_halus: true }], snd)).toThrow();
    const still = build([{ op: 'add_clip', track_kind: 'video', media: V, start_ms: 0, duration_ms: 1000, freeze: true }]);
    expect(() => build([{ op: 'set_motion', clip_id: first(still).clip_id, gerak_halus: true }], still)).toThrow();
  });
  it('without the option (or when it has no effect) the render plan is unchanged', () => {
    const plain = plan({ speed: 0.5 });
    expect(plain.graph).toContain('setpts=PTS/0.5,fps=30,');
    expect(plain.graph).not.toContain('minterpolate');
    const same = plan({ speed: 0.5, gerak_halus: true }, 60);
    expect([same.graph, same.args]).toEqual([plan({ speed: 0.5 }, 60).graph, plan({ speed: 0.5 }, 60).args]);
    const on = plan({ speed: 0.5, gerak_halus: true });
    expect(on.graph).toContain('minterpolate=fps=30:mi_mode=mci');
    expect(on.total_frames).toBe(plain.total_frames);
    const win = (p: typeof on) => [Number(p.args[p.args.indexOf('-ss') + 1]), Number(p.args[p.args.indexOf('-t') + 1])];
    expect(win(plain)).toEqual([1, 0.5]);
    expect(win(on)).toEqual([1, 0.6]);
    // Reversed: the extra source lies before the piece.
    expect(win(plan({ speed: 0.5, gerak_halus: true, reverse: true }))).toEqual([0.9, 0.6]);
  });
});

describe.skipIf(!hasFfmpeg)('gerak lambat halus: render nyata', () => {
  it('new in-between pictures, exact length, moving until the last frame, same sound', async () => {
    const fx = await fixtureWorkspace();
    const svc = new StorageService(fx.ws);
    // A textured picture panning 6 px per frame, 1 s (30 fps): the clips below use it to its very end.
    const f = path.join(fx.src, 'geser.mp4');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=800x320:r=30:d=1', '-f', 'lavfi', '-i', 'sine=f=440:d=1:sample_rate=48000', '-vf', "trim=end_frame=1,loop=29:1:0,setpts=N/(30*TB),crop=180:320:6*n:0", '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '8', '-c:a', 'aac', '-shortest', f], { windowsHide: true });
    const m = await svc.importMedia({ sourcePath: f, scope: { kind: 'shared' }, actor: 'user' });
    const media = { media_id: m.media.media_id, version_id: m.version.version_id };
    const render = async (pid: string, extra: Record<string, unknown>) => {
      await createProject(fx.ws, { project_id: pid, name: pid });
      await svc.editTimeline({ project_id: pid, expected_revision: 0, actor: 'user', ops: [{ op: 'add_clip', track_kind: 'video', media, start_ms: 0, duration_ms: 1900, ...extra }] as never });
      const res = await renderProject(fx.ws, { project_id: pid, output_name: `${pid}.mp4`, actor: 'user' }, { settings: { short_side: 180, preset: 'ultrafast', crf: 10 } as never });
      expect(res.status).toBe('completed');
      return path.join(fx.ws.root, (await listOutputs(fx.ws, pid))[0]!.rel);
    };
    // Mean luma difference between neighbouring frames.
    const steps = (file: string) => {
      const b = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true, maxBuffer: 1 << 28 });
      const size = 180 * 320;
      const out: number[] = [];
      for (let k = 1; k < b.length / size; k++) {
        let d = 0;
        for (let i = 0; i < size; i += 7) d += Math.abs(b[k * size + i]! - b[(k - 1) * size + i]!);
        out.push(d / (size / 7));
      }
      return out;
    };
    const pcm = (file: string) => execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-ac', '1', '-f', 's16le', '-'], { windowsHide: true, maxBuffer: 1 << 26 });
    const kasar = await render('kasar', { speed: 0.5 });
    const halus = await render('halus', { speed: 0.5, gerak_halus: true });
    const mundur = await render('mundur', { speed: 0.5, gerak_halus: true, reverse: true });
    const penuh = await render('penuh', { speed: 0.25, gerak_halus: true, fit: 'isi', in_ms: 100 });
    const still = (s: number[]) => s.filter((d) => d < 0.4).length; // a repeated picture is ~0; the slowest pan here is 0.8+
    const a = steps(kasar);
    expect(a.length).toBe(56);
    expect(still(a)).toBeGreaterThan(24); // every other frame is a repeat
    for (const [name, file] of [['halus', halus], ['mundur', mundur], ['penuh', penuh]] as const) {
      const s = steps(file);
      expect(s.length, name).toBe(56);
      expect(still(s), `${name}: ${s.map((d) => d.toFixed(1)).join(' ')}`).toBe(0);
    }
    // Same sound, same length. Only the last ~25 ms differ: the plain render runs out of source inside
    // the tempo filter and ends in silence, this one has the extra source and plays on to the cut.
    const [p, q] = [pcm(halus), pcm(kasar)];
    expect(p.length).toBe(q.length);
    const ujung = p.length - 2 * 48 * 30;
    let beda = 0;
    for (let i = 0; i < ujung; i += 2) beda = Math.max(beda, Math.abs(p.readInt16LE(i) - q.readInt16LE(i)));
    expect(beda).toBeLessThan(330);
    const keras = (x: Buffer) => {
      let e = 0;
      for (let i = p.length - 2 * 48 * 18; i < p.length - 2 * 48 * 10; i += 2) e += Math.abs(x.readInt16LE(i));
      return e / (48 * 8);
    };
    expect(keras(q)).toBeLessThan(100);
    expect(keras(p)).toBeGreaterThan(500);
  }, 180_000);
});
