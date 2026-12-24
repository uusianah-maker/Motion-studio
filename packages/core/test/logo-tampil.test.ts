import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { type BrandKit, EMPTY_BRAND, brandRenderRefs, validateBrandInput } from '../src/storage/brand.js';
import { autoLogoOp } from '../src/storage/engine.js';
import { logoOverlay, logoSpan, logoTengah, logoXY, penutupMulai, pojokTerdekat } from '../src/storage/logo.js';
import { type Timeline, validateTimeline } from '../src/storage/project.js';
import { buildRenderPlan } from '../src/storage/render.js';
import { applyOps, validateOps } from '../src/storage/timeline.js';

const run = promisify(execFile);
const V = { media_id: 'm_v', version_id: 'v_v' };
const P = { media_id: 'm_p', version_id: 'v_p' };
const L = { media_id: 'm_l', version_id: 'v_l' };
const kit = (logo: object = {}, rest: object = {}): BrandKit => ({ ...EMPTY_BRAND, outro: { ref: P, detik: 2 }, logo: { ref: L, corner: 'tr', size: 20, opacity: 1, show: 'hingga_footage', ...logo }, ...rest }) as unknown as BrandKit;
const klip = (ref: typeof V, a: number, b: number) => ({ media: ref, start_ms: a, end_ms: b });
const timeline = (extra: Record<string, unknown>[] = []): Timeline => {
  let n = 0;
  return applyOps(
    { tracks: [] } as unknown as Timeline,
    validateOps([{ op: 'add_clip', track_kind: 'video', media: V, start_ms: 0, duration_ms: 2000 }, { op: 'add_clip', track_kind: 'broll', media: P, start_ms: 2000, duration_ms: 1000 }, ...extra]),
    () => `c_${++n}`,
    () => 10_000,
  );
};

describe('logo merek: kapan tampil', () => {
  it('rentang tiap pilihan, dengan dan tanpa penutup', () => {
    expect(logoSpan('sepanjang', 12_000, 10_000)).toEqual([0, 12_000]);
    expect(logoSpan('sepanjang+penutup', 12_000, 10_000)).toEqual([0, 12_000]);
    expect(logoSpan('hingga_footage', 12_000, 10_000)).toEqual([0, 10_000]);
    expect(logoSpan('penutup', 12_000, 10_000)).toEqual([10_000, 12_000]);
    expect(logoSpan('hingga_footage', 12_000, null)).toEqual([0, 12_000]);
    expect(logoSpan('penutup', 12_000, null)).toEqual([10_000, 12_000]);
    expect(logoSpan('hingga_footage', 2_000, 0)).toBeNull();
  });
  it('awal penutup: di b-roll atau video, terpotong dua = satu, dipakai di tengah = bukan penutup', () => {
    const t = (kind: string, ...clips: ReturnType<typeof klip>[]) => ({ kind, clips });
    expect(penutupMulai([t('video', klip(V, 0, 10_000)), t('broll', klip(P, 10_000, 12_000))], ['v_p'])).toBe(10_000);
    expect(penutupMulai([t('video', klip(V, 0, 10_000), klip(P, 10_000, 11_000), klip(P, 11_000, 12_000))], ['v_p'])).toBe(10_000);
    expect(penutupMulai([t('video', klip(P, 0, 1_000), klip(V, 1_000, 9_000), klip(P, 9_000, 11_000))], ['v_p'])).toBe(9_000);
    expect(penutupMulai([t('video', klip(P, 0, 1_000), klip(V, 1_000, 9_000))], ['v_p'])).toBeNull();
    expect(penutupMulai([t('video', klip(V, 0, 9_000))], ['v_p'])).toBeNull();
  });
  it('pilihan di proyek menang atas Brand; tanpa pilihan ikut Brand', () => {
    const ikut = timeline([{ op: 'set_brand_logo', on: true }]);
    expect(brandRenderRefs(ikut, kit()).logo).toMatchObject({ show: 'hingga_footage', penutup: ['v_p'] });
    const sendiri = timeline([{ op: 'set_brand_logo', on: true, show: 'sepanjang' }]);
    expect(brandRenderRefs(sendiri, kit()).logo!.show).toBe('sepanjang');
    expect(validateTimeline(sendiri, 't')).toMatchObject({ brand_logo: true, brand_logo_show: 'sepanjang' });
    expect(() => validateOps([{ op: 'set_brand_logo', on: true, show: 'kadang' }])).toThrow();
  });
  it('pasang logo otomatis mengikuti "Kapan tampil" dan posisi bebas', () => {
    const ops = [{ op: 'add_clip', track_kind: 'video', media: V, start_ms: 0, duration_ms: 10_000 }, { op: 'add_clip', track_kind: 'broll', media: P, start_ms: 10_000, duration_ms: 2_000 }];
    const op = autoLogoOp(kit({ corner: 'custom', x: 0.3, y: 0.7 }, { logo_otomatis: true }), ops)!;
    expect(op).toMatchObject({ start_ms: 0, duration_ms: 10_000, overlay: { pos: 'c', dx: -0.2, dy: 0.2, skala: 20 } });
    expect((op.overlay as Record<string, unknown>).sepanjang).toBeUndefined();
    expect(autoLogoOp(kit({ show: 'sepanjang' }, { logo_otomatis: true }), ops)).toMatchObject({ duration_ms: 12_000, overlay: { pos: 'tr', sepanjang: true } });
    const lain = [ops[0]!, { ...ops[1]!, media: { media_id: 'm_x', version_id: 'v_x' } }];
    expect(autoLogoOp(kit({}, { logo_otomatis: true }), lain, ['v_x'])).toMatchObject({ duration_ms: 10_000 });
  });
});

describe('logo merek: posisi bebas', () => {
  it('validasi: custom wajib x,y 0..1; pojok membuang x,y; pilihan lama tetap sah', () => {
    const v = (logo: object) => validateBrandInput({ name: 'Tes', logo: { ref: L, size: 18, opacity: 1, show: 'sepanjang', ...logo } }).logo;
    expect(v({ corner: 'custom', x: 0.25, y: 0.8 })).toMatchObject({ corner: 'custom', x: 0.25, y: 0.8 });
    expect(v({ corner: 'tl', x: 0.25, y: 0.8 })).not.toHaveProperty('x');
    expect(() => v({ corner: 'custom' })).toThrow();
    expect(() => v({ corner: 'custom', x: 1.2, y: 0.5 })).toThrow();
    expect(v({ corner: 'br', show: 'hingga_footage' })!.show).toBe('hingga_footage');
  });
  it('logo selalu utuh di dalam layar; mesin mendapat pojok terdekat', () => {
    expect(logoTengah({ corner: 'custom', size: 20, x: 0, y: 1 }, 9 / 16, 1)).toEqual({ x: 0.1, y: 1 - (0.2 * 9) / 16 / 2 });
    expect(logoTengah({ corner: 'tl', size: 20 }, 9 / 16, 1).x).toBeCloseTo(0.14);
    expect(pojokTerdekat({ corner: 'custom', size: 20, x: 0.8, y: 0.9 })).toBe('br');
    expect(logoXY({ corner: 'tr', size: 20 }, 1080, 1920)).toEqual({ x: 'W-w-43', y: '43' });
    expect(logoOverlay({ corner: 'bl', size: 20, opacity: 0.5 })).toMatchObject({ pos: 'bl', skala: 20, opasitas: 0.5 });
  });
});

describe('logo merek: hasil render sungguhan', () => {
  it('logo merah di tempat bebas tampil sampai frame terakhir footage, hilang tepat di frame pertama penutup', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ms-logo-'));
    try {
      const ff = (...a: string[]) => run('ffmpeg', ['-v', 'error', '-y', ...a], { cwd: dir });
      for (const [f, warna] of [['v.mp4', 'blue'], ['p.mp4', 'green']] as const) await ff('-f', 'lavfi', '-i', `color=${warna}:s=180x320:r=30:d=4`, '-pix_fmt', 'yuv420p', f);
      await ff('-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', 'l.png');
      const probe = { duration_ms: 4000, width: 180, height: 320, fps: 30, video_codec: 'h264', audio_codec: null } as never;
      const inputs = new Map([['v_v', { path: path.join(dir, 'v.mp4'), probe }], ['v_p', { path: path.join(dir, 'p.mp4'), probe }]]);
      const render = async (show: 'hingga_footage' | 'penutup' | 'sepanjang') => {
        const plan = buildRenderPlan(timeline([{ op: 'set_brand_logo', on: true }]), inputs, { short_side: 360, fps: 30, preset: 'ultrafast', crf: 18 } as never, null, null, { font: null, logo: { path: path.join(dir, 'l.png'), corner: 'custom', x: 0.3, y: 0.7, size: 20, opacity: 1, show, penutup: ['v_p'] } });
        await fsp.writeFile(path.join(dir, 'graph.txt'), plan.graph);
        await fsp.rm(path.join(dir, 'out.mp4'), { force: true });
        await run('ffmpeg', plan.args, { cwd: dir });
        const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', 'out.mp4', '-vf', `crop=2:2:${Math.round(plan.width * 0.3)}:${Math.round(plan.height * 0.7)},scale=1:1,format=rgb24`, '-f', 'rawvideo', '-'], { cwd: dir, encoding: 'buffer' });
        return Array.from({ length: stdout.length / 3 }, (_, i) => stdout[i * 3]! > 150);
      };
      const nyala = await render('hingga_footage');
      expect(nyala).toHaveLength(90);
      expect(nyala.indexOf(false)).toBe(60);
      expect(nyala.slice(60).some(Boolean)).toBe(false);
      const akhir = await render('penutup');
      expect(akhir.indexOf(true)).toBe(60);
      expect(akhir.slice(60).every(Boolean)).toBe(true);
      expect((await render('sepanjang')).every(Boolean)).toBe(true);
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
