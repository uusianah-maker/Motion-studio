import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { daftarTemplate, hapusTemplate, ingatTemplateTerakhir, penutupMerek, simpanTemplate } from '../src/storage/batchTemplate.js';
import { type BrandKit, EMPTY_BRAND } from '../src/storage/brand.js';
import { engineJobDir, loadEnginePlan, prepareEngineJob, terapkanLogoTemplate, validateEngineJob } from '../src/storage/engine.js';
import { isStorageError } from '../src/storage/errors.js';
import { StorageService } from '../src/storage/service.js';
import { createProject } from '../src/storage/workspace.js';
import { fixtureWorkspace } from './fixtures.js';

/**
 * Template Batch Remix (17 Des): logo merek + video penutup untuk semua varian satu penyusunan.
 * Diterapkan ke salinan brand_kit.json job (kontrak mesin tetap) dan ke rencana tiap varian.
 */
const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const code = (fn: () => unknown) => {
  try {
    fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? e.code : 'RAW';
  }
};
const brief = { produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' };
const R = { media_id: 'm_1', version_id: 'v_1' };
const batchJob = (extra: Record<string, unknown> = {}) => ({ project_id: 'g', mode: 'batch', sources: [], preset: 'standar', brief, ai: false, batch: { batch: '2026-12-16_b', jumlah: 2, tujuan: 'konversi' }, ...extra });

describe('template Batch Remix: pemeriksaan permintaan', () => {
  it('menerima {logo, penutup: ref | null}, menolak yang lain', () => {
    const t = validateEngineJob(batchJob({ template: { nama: ' Promo ', logo: 'akhir', penutup: { ref: R } } })).template;
    expect(t).toEqual({ nama: 'Promo', logo: 'akhir', penutup: { ref: R } });
    expect(validateEngineJob(batchJob({ template: { logo: 'tidak', penutup: null } })).template).toEqual({ logo: 'tidak', penutup: null });
    expect(validateEngineJob(batchJob())).not.toHaveProperty('template');
    const jelek: unknown[] = ['x', null, { logo: 'banyak', penutup: null }, { logo: 'akhir' }, { logo: 'akhir', penutup: null, x: 1 }, { logo: 'akhir', penutup: { ref: { media_id: '../a', version_id: 'v' } } }, { logo: 'akhir', penutup: null, nama: 'x'.repeat(41) }];
    for (const j of jelek) expect(code(() => validateEngineJob(batchJob({ template: j }))), JSON.stringify(j)).toBe('EDIT_INVALID');
  });
  it('hanya Batch, dan tidak bersama penutup terpisah', () => {
    const S = [{ kunci: '$sumber', ref: R }];
    expect(code(() => validateEngineJob({ project_id: 'g', mode: 'generate', sources: S, preset: 'p', brief, ai: false, template: { logo: 'tidak', penutup: null } }))).toBe('EDIT_INVALID');
    expect(code(() => validateEngineJob(batchJob({ template: { logo: 'tidak', penutup: null }, penutup: null })))).toBe('EDIT_INVALID');
    // Generate tanpa template: persis seperti dulu.
    expect(validateEngineJob({ project_id: 'g', mode: 'generate', sources: S, preset: 'p', brief, ai: false })).not.toHaveProperty('template');
  });
});

describe('template Batch Remix: logo di rencana varian', () => {
  const logoRef = { media_id: 'm_logo', version_id: 'v_logo' };
  const kit = { ...EMPTY_BRAND, logo: { ref: logoRef, corner: 'tr', size: 15, opacity: 0.9, show: 'sepanjang' }, logo_otomatis: true } as unknown as BrandKit;
  const tanpaLogo = { ...EMPTY_BRAND } as unknown as BrandKit;
  const video = (start: number, dur: number) => ({ op: 'add_clip', track_kind: 'video', media: R, start_ms: start, duration_ms: dur });
  const penutup = { op: 'add_clip', track_kind: 'broll', media: { media_id: 'm_p', version_id: 'v_p' }, start_ms: 10_000, duration_ms: 2_000 };
  const dasar = [{ op: 'set_canvas', ratio: '9:16' }, { op: 'set_brand_logo', on: true }, video(0, 10_000), penutup];
  const sakelar = (ops: Record<string, unknown>[]) => ops.filter((o) => o.op === 'set_brand_logo');
  const overlays = (ops: Record<string, unknown>[]) => ops.filter((o) => o.op === 'add_clip' && o.track_kind === 'overlay');

  it('tidak: tanpa saklar logo dan tanpa overlay logo', () => {
    const o = terapkanLogoTemplate(kit, dasar, 'tidak', 10_000);
    expect(sakelar(o)).toHaveLength(0);
    expect(overlays(o)).toHaveLength(0);
    expect(o).toHaveLength(dasar.length - 1);
  });
  it('sepanjang: saklar logo menyala, tanpa overlay (mesin yang mematikan logo pun dinyalakan)', () => {
    const o = terapkanLogoTemplate(kit, [{ op: 'set_brand_logo', on: false }, ...dasar.slice(2)], 'sepanjang', 10_000);
    expect(sakelar(o)).toEqual([{ op: 'set_brand_logo', on: true, show: 'sepanjang' }]);
    expect(overlays(o)).toHaveLength(0);
  });
  it('akhir: logo besar di bagian atas hanya selama klip penutup, saklar mati', () => {
    const o = terapkanLogoTemplate(kit, dasar, 'akhir', 10_000);
    expect(sakelar(o)).toHaveLength(0);
    const [ov] = overlays(o);
    expect(overlays(o)).toHaveLength(1);
    expect(ov).toMatchObject({ media: logoRef, start_ms: 10_000, duration_ms: 2_000, overlay: { pos: 'c', dy: -0.3, skala: 40, layer: 999 } });
    expect((ov!.overlay as Record<string, unknown>).sepanjang).toBeUndefined();
  });
  it('akhir: kotak logo tidak bertumpuk dengan teks ajakan (y 0,45) maupun tagline layar penutup (y 0,5)', () => {
    // Layar 9:16, logo persegi (terburuk untuk logo yang tidak terlalu tinggi): tinggi = lebar logo.
    const kotak = (ov: Record<string, unknown>) => {
      const o = ov.overlay as { skala: number; dy: number };
      const tinggi = (o.skala / 100) * (9 / 16);
      const tengah = 0.5 + o.dy;
      return { atas: tengah - tinggi / 2, bawah: tengah + tinggi / 2 };
    };
    const cta = { op: 'add_clip', track_kind: 'text', text: 'Klik keranjang', start_ms: 7_500, duration_ms: 2_500, style: { x: 0.5, y: 0.45, size: 6 } };
    const tagline = { op: 'add_clip', track_kind: 'text', text: 'Tagline', start_ms: 10_000, duration_ms: 2_000, style: { x: 0.5, y: 0.5, size: 6 } };
    for (const [ops, mulai] of [[[video(0, 10_000), cta], null], [[...dasar, tagline], 10_000]] as const) {
      const [ov] = overlays(terapkanLogoTemplate(kit, ops, 'akhir', mulai));
      const k = kotak(ov!);
      const teks = (ops as readonly Record<string, unknown>[]).filter((o) => o.track_kind === 'text');
      expect(teks.length).toBeGreaterThan(0);
      for (const t of teks) {
        const y = (t.style as { y: number }).y;
        // Setengah tinggi teks ajakan dianggap 0,05 dari tinggi layar: kotak logo harus berhenti sebelum itu.
        expect(k.bawah, String(t.text)).toBeLessThan(y - 0.05);
        expect(k.atas).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('akhir tanpa video penutup: 2 detik terakhir', () => {
    const o = terapkanLogoTemplate(kit, [video(0, 8_000)], 'akhir', null);
    expect(overlays(o)[0]).toMatchObject({ start_ms: 6_000, duration_ms: 2_000 });
    const pendek = terapkanLogoTemplate(kit, [video(0, 1_500)], 'akhir', null);
    expect(overlays(pendek)[0]).toMatchObject({ start_ms: 0, duration_ms: 1_500 });
  });
  it('sepanjang_akhir: saklar menyala dan logo besar di penutup', () => {
    const o = terapkanLogoTemplate(kit, dasar, 'sepanjang_akhir', 10_000);
    expect(sakelar(o)).toEqual([{ op: 'set_brand_logo', on: true, show: 'sepanjang' }]);
    expect(overlays(o)).toHaveLength(1);
  });
  it('hingga_footage: logo pojok saja, berhenti di penutup (tertulis di proyek)', () => {
    const o = terapkanLogoTemplate(kit, dasar, 'hingga_footage', 10_000);
    expect(sakelar(o)).toEqual([{ op: 'set_brand_logo', on: true, show: 'hingga_footage' }]);
    expect(overlays(o)).toHaveLength(0);
  });
  it('merek tanpa file logo: tidak ada logo apa pun', () => {
    for (const l of ['tidak', 'sepanjang', 'hingga_footage', 'akhir', 'sepanjang_akhir'] as const) {
      const o = terapkanLogoTemplate(tanpaLogo, dasar, l, 10_000);
      expect(sakelar(o)).toHaveLength(0);
      expect(overlays(o)).toHaveLength(0);
    }
  });
  it('tidak mengubah daftar masukan', () => {
    const salin = JSON.stringify(dasar);
    terapkanLogoTemplate(kit, dasar, 'akhir', 10_000);
    expect(JSON.stringify(dasar)).toBe(salin);
  });
});

describe('template Batch Remix: job nyata (salinan Brand Kit + rencana varian)', () => {
  it('tiap template menghasilkan Brand Kit job dan rencana varian yang sesuai', async () => {
    const fx = await fixtureWorkspace();
    const svc = new StorageService(fx.ws);
    const gen = async (name: string, args: string[], scope: { kind: 'shared' }) => {
      const f = path.join(fx.src, name);
      execFileSync(FFMPEG, ['-v', 'error', ...args, f], { windowsHide: true });
      const r = await svc.importMedia({ sourcePath: f, scope, actor: 'user' });
      return { media_id: r.media.media_id, version_id: r.version.version_id };
    };
    await createProject(fx.ws, { project_id: 'g', name: 'G' });
    const logo = await gen('logo.png', ['-f', 'lavfi', '-i', 'color=c=white:s=64x64', '-frames:v', '1'], { kind: 'shared' });
    const outroA = await gen('penutup-a.mp4', ['-f', 'lavfi', '-i', 'color=c=red:s=180x320:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'], { kind: 'shared' });
    const outroB = await gen('penutup-b.mp4', ['-f', 'lavfi', '-i', 'color=c=blue:s=180x320:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'], { kind: 'shared' });
    await svc.createBrand({
      kit: {
        name: 'Aysilla',
        kode: 'AYS',
        logo: { ref: logo, corner: 'tr', size: 15, opacity: 1, show: 'sepanjang' },
        outro: { ref: outroA, detik: 2 },
        aset: [{ id: 'penutup-b', ref: outroB, jenis: 'penutup', nama: 'Penutup B' }],
        presets: [{ id: 'standar', nama: 'Standar', penutup: { end_card: false } }, { id: 'lain', nama: 'Lain' }],
      },
      actor: 'user',
    });
    const run = async (extra: Record<string, unknown>, preset = 'standar') => {
      const s = await prepareEngineJob(fx.ws, validateEngineJob(batchJob({ preset, ...extra })));
      const dir = engineJobDir(fx.ws, 'g', s.job_id);
      const read = async (f: string) => JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
      const ada = await fsp.stat(path.join(dir, 'template.json')).then(() => true, () => false);
      return { s, dir, kit: await read('brand_kit.json'), refs: (await read('refs.json')).refs, job: await read('job.json'), ada };
    };

    // Tanpa template: persis seperti dulu (tidak ada template.json, preset dan logo tidak disentuh).
    const lama = await run({});
    expect(lama.ada).toBe(false);
    expect(lama.kit.preset.standar.penutup).toEqual({ end_card: false });
    expect(lama.kit.visual.logo.tampil).toBe('sepanjang');
    expect(lama.kit.visual.penutup).toEqual({ aset: '$penutup', detik: 2 });

    // Logo di akhir + penutup dari pustaka: end card menyala, penutup B, durasi dari berkasnya.
    const akhir = await run({ template: { nama: 'Logo di akhir', logo: 'akhir', penutup: { ref: outroB } } });
    expect(akhir.ada).toBe(true);
    expect(akhir.job).not.toHaveProperty('template');
    expect(akhir.kit.preset.standar.penutup.end_card).toBe(true);
    expect(akhir.kit.visual.penutup).toEqual({ aset: '$penutup', detik: 2 });
    const p = akhir.kit.aset.filter((a: { kunci: string }) => a.kunci === '$penutup');
    expect(p).toHaveLength(1);
    expect(p[0].durasi_ms).toBeGreaterThan(2_000);
    expect(akhir.refs.$penutup).toEqual(outroB);
    expect(akhir.kit.visual.logo.tampil).toBe('penutup');

    // Sepanjang + akhir; preset yang tidak punya blok penutup tetap dapat end card.
    const both = await run({ template: { logo: 'sepanjang_akhir', penutup: { ref: outroA } } }, 'lain');
    expect(both.kit.preset.lain.penutup.end_card).toBe(true);
    expect(both.kit.visual.logo.tampil).toBe('sepanjang+penutup');

    // Sepanjang tanpa penutup: end card dimatikan walau preset memintanya, tanpa aset penutup.
    const polos = await run({ template: { logo: 'sepanjang', penutup: null } });
    expect(polos.kit.preset.standar.penutup.end_card).toBe(false);
    expect(polos.kit.visual.penutup).toEqual({ aset: null, detik: 2 });
    expect(polos.refs).not.toHaveProperty('$penutup');
    expect(polos.kit.visual.logo.tampil).toBe('sepanjang');

    // Tidak ada logo: logo dimatikan di salinan Brand Kit.
    const tanpa = await run({ template: { logo: 'tidak', penutup: null } });
    expect(tanpa.kit.visual.logo).toBeNull();

    // Penutup yang tidak dikenal ditolak sebelum job dibuat.
    await expect(run({ template: { logo: 'akhir', penutup: { ref: { media_id: 'm_x', version_id: 'v_x' } } } })).rejects.toMatchObject({ code: 'EDIT_INVALID' });

    // Rencana varian: ops dari mesin + template → logo sesuai pilihan; "pasang logo otomatis" tidak ikut menambah logo.
    const rencana = async (ws: typeof fx.ws, p: string, j: string, v: string) => ((await loadEnginePlan(ws, null, p, j, v)).ops as Record<string, unknown>[]);
    const tulisVarian = async (dir: string, adaPenutup = true) => {
      const out = path.join(dir, 'out', 'varian-001');
      await fsp.mkdir(out, { recursive: true });
      await fsp.writeFile(path.join(out, 'ops.json'), JSON.stringify({ schema: 'ms-ops/1', ops: [{ op: 'set_canvas', ratio: '9:16' }, { op: 'set_brand_logo', on: true }, { op: 'add_clip', track_kind: 'video', media: '$logo', start_ms: 0, duration_ms: 8_000 }, ...(adaPenutup ? [{ op: 'add_clip', track_kind: 'broll', media: '$penutup', start_ms: 8_000, duration_ms: 2_000 }] : [])] }));
    };
    await tulisVarian(akhir.dir);
    const rAkhir = await rencana(fx.ws, 'g', akhir.s.job_id, 'varian-001');
    const ovA = rAkhir.filter((o) => o.op === 'add_clip' && o.track_kind === 'overlay');
    expect(rAkhir.filter((o) => o.op === 'set_brand_logo')).toHaveLength(0);
    expect(ovA).toHaveLength(1);
    expect(ovA[0]).toMatchObject({ start_ms: 8_000, duration_ms: 2_000 });
    await tulisVarian(both.dir);
    const rBoth = await rencana(fx.ws, 'g', both.s.job_id, 'varian-001');
    expect(rBoth.filter((o) => o.op === 'set_brand_logo')).toEqual([{ op: 'set_brand_logo', on: true, show: 'sepanjang' }]);
    expect(rBoth.filter((o) => o.op === 'add_clip' && o.track_kind === 'overlay')).toHaveLength(1);
    await tulisVarian(tanpa.dir, false);
    const rTanpa = await rencana(fx.ws, 'g', tanpa.s.job_id, 'varian-001');
    expect(rTanpa.some((o) => o.op === 'set_brand_logo' || o.track_kind === 'overlay')).toBe(false);
    await tulisVarian(polos.dir, false);
    const rSep = await rencana(fx.ws, 'g', polos.s.job_id, 'varian-001');
    expect(rSep.filter((o) => o.op === 'set_brand_logo')).toEqual([{ op: 'set_brand_logo', on: true, show: 'sepanjang' }]);
    expect(rSep.some((o) => o.track_kind === 'overlay')).toBe(false);
  }, 120_000);

  it('merek dengan "pasang logo otomatis": tidak/akhir tidak menambah logo pojok, sepanjang memakai satu saklar saja', async () => {
    const fx = await fixtureWorkspace();
    const svc = new StorageService(fx.ws);
    const f = path.join(fx.src, 'logo-otomatis.png');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=64x64', '-frames:v', '1', f], { windowsHide: true });
    const r = await svc.importMedia({ sourcePath: f, scope: { kind: 'shared' }, actor: 'user' });
    const logo = { media_id: r.media.media_id, version_id: r.version.version_id };
    await createProject(fx.ws, { project_id: 'g', name: 'G' });
    await svc.createBrand({ kit: { name: 'Otomatis', kode: 'OTO', logo: { ref: logo, corner: 'tr', size: 15, opacity: 1, show: 'sepanjang' }, logo_otomatis: true }, actor: 'user' });
    const rencana = async (template: Record<string, unknown>) => {
      const s = await prepareEngineJob(fx.ws, validateEngineJob(batchJob({ template })));
      const dir = engineJobDir(fx.ws, 'g', s.job_id);
      const out = path.join(dir, 'out', 'varian-001');
      await fsp.mkdir(out, { recursive: true });
      await fsp.writeFile(path.join(out, 'ops.json'), JSON.stringify({ schema: 'ms-ops/1', ops: [{ op: 'set_canvas', ratio: '9:16' }, { op: 'add_clip', track_kind: 'video', media: '$logo', start_ms: 0, duration_ms: 8_000 }] }));
      return (await loadEnginePlan(fx.ws, null, 'g', s.job_id, 'varian-001')).ops as Record<string, unknown>[];
    };
    const sepanjangOv = (ops: Record<string, unknown>[]) => ops.filter((o) => o.track_kind === 'overlay' && (o.overlay as { sepanjang?: boolean }).sepanjang);
    for (const logoPilihan of ['tidak', 'akhir']) {
      const ops = await rencana({ logo: logoPilihan, penutup: null });
      expect(sepanjangOv(ops), logoPilihan).toHaveLength(0);
      expect(ops.filter((o) => o.op === 'set_brand_logo'), logoPilihan).toHaveLength(0);
    }
    const sep = await rencana({ logo: 'sepanjang', penutup: null });
    expect(sepanjangOv(sep)).toHaveLength(0);
    expect(sep.filter((o) => o.op === 'set_brand_logo')).toEqual([{ op: 'set_brand_logo', on: true, show: 'sepanjang' }]);
  }, 120_000);
});

describe('template Batch Remix: daftar, simpan, hapus, template terakhir', () => {
  it('bawaan selalu ada; simpan per merek; nama unik; hapus; terakhir diingat', async () => {
    const fx = await fixtureWorkspace();
    const svc = new StorageService(fx.ws);
    const f = path.join(fx.src, 'p.mp4');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=180x320:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f], { windowsHide: true });
    const r = await svc.importMedia({ sourcePath: f, scope: { kind: 'shared' }, actor: 'user' });
    const outro = { media_id: r.media.media_id, version_id: r.version.version_id };
    const a = (await svc.createBrand({ kit: { name: 'Aysilla', kode: 'AYS', outro: { ref: outro, detik: 2 } }, actor: 'user' })).result;
    const b = (await svc.createBrand({ kit: { name: 'ALN', kode: 'ALN' }, actor: 'user' })).result;

    const d0 = await daftarTemplate(fx.ws, a.brand_id);
    expect(d0.daftar.map((x) => x.nama)).toEqual(['Logo di akhir', 'Logo sepanjang video', 'Polos']);
    expect(d0.daftar.every((x) => x.bawaan)).toBe(true);
    expect(d0.terakhir).toBeNull();
    expect(d0.daftar[0]).toMatchObject({ logo: 'akhir', penutup: outro, penutup_hilang: false });
    expect(d0.daftar[1]).toMatchObject({ logo: 'sepanjang', penutup: null });
    expect(d0.daftar[2]).toMatchObject({ logo: 'tidak', penutup: null });
    // Merek tanpa video penutup: "Logo di akhir" tetap ada, tanpa penutup.
    expect((await daftarTemplate(fx.ws, b.brand_id)).daftar[0]).toMatchObject({ logo: 'akhir', penutup: null });
    expect(penutupMerek(a)).toEqual(outro);

    const { id } = await simpanTemplate(fx.ws, a.brand_id, { nama: '  Promo 12.12 ', logo: 'sepanjang_akhir', penutup: outro });
    const d1 = await daftarTemplate(fx.ws, a.brand_id);
    expect(d1.daftar).toHaveLength(4);
    expect(d1.daftar[3]).toMatchObject({ id, nama: 'Promo 12.12', bawaan: false, logo: 'sepanjang_akhir', penutup: outro });
    expect(d1.daftar[3]!.ringkas).toMatch(/pojok/);
    // Per merek: merek lain tidak melihatnya.
    expect((await daftarTemplate(fx.ws, b.brand_id)).daftar).toHaveLength(3);

    // Nama kembar (juga dengan bawaan, beda huruf besar) ditolak; nama kosong / terlalu panjang ditolak.
    for (const nama of ['promo 12.12', 'POLOS', '', '   ', 'x'.repeat(41)]) await expect(simpanTemplate(fx.ws, a.brand_id, { nama, logo: 'tidak', penutup: null }), nama).rejects.toMatchObject({ code: 'EDIT_INVALID' });
    await expect(simpanTemplate(fx.ws, a.brand_id, { nama: 'Baru', logo: 'aneh', penutup: null })).rejects.toMatchObject({ code: 'EDIT_INVALID' });
    await expect(simpanTemplate(fx.ws, a.brand_id, { nama: 'Baru', logo: 'tidak', penutup: { media_id: 'm_x', version_id: 'v_x' } })).rejects.toMatchObject({ code: 'EDIT_INVALID' });
    await expect(simpanTemplate(fx.ws, a.brand_id, { nama: 'Baru', logo: 'tidak', penutup: undefined })).rejects.toMatchObject({ code: 'EDIT_INVALID' });
    await expect(simpanTemplate(fx.ws, 'br_tidak_ada', { nama: 'Baru', logo: 'tidak', penutup: null })).rejects.toBeTruthy();

    // Terakhir: bawaan atau buatan tim; id asing ditolak; hilang bila templatenya dihapus.
    await ingatTemplateTerakhir(fx.ws, a.brand_id, id);
    expect((await daftarTemplate(fx.ws, a.brand_id)).terakhir).toBe(id);
    await ingatTemplateTerakhir(fx.ws, a.brand_id, 'bawaan-polos');
    expect((await daftarTemplate(fx.ws, a.brand_id)).terakhir).toBe('bawaan-polos');
    await expect(ingatTemplateTerakhir(fx.ws, a.brand_id, 't-tidak-ada')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await ingatTemplateTerakhir(fx.ws, a.brand_id, id);

    // Hapus: bawaan ditolak; buatan tim hilang dan terakhir dilupakan; hapus dua kali = tidak ditemukan.
    await expect(hapusTemplate(fx.ws, a.brand_id, 'bawaan-polos')).rejects.toMatchObject({ code: 'EDIT_INVALID' });
    await hapusTemplate(fx.ws, a.brand_id, id);
    const d2 = await daftarTemplate(fx.ws, a.brand_id);
    expect(d2.daftar).toHaveLength(3);
    expect(d2.terakhir).toBeNull();
    await expect(hapusTemplate(fx.ws, a.brand_id, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // Dibatalkan = simpan lagi dengan nama yang sama: id yang sama kembali.
    expect((await simpanTemplate(fx.ws, a.brand_id, { nama: 'Promo 12.12', logo: 'sepanjang_akhir', penutup: outro })).id).toBe(id);
  }, 120_000);

  it('batas 30 template per merek', async () => {
    const fx = await fixtureWorkspace();
    const svc = new StorageService(fx.ws);
    const a = (await svc.createBrand({ kit: { name: 'Aysilla', kode: 'AYS' }, actor: 'user' })).result;
    for (let i = 0; i < 30; i++) await simpanTemplate(fx.ws, a.brand_id, { nama: `T ${i}`, logo: 'tidak', penutup: null });
    await expect(simpanTemplate(fx.ws, a.brand_id, { nama: 'T 31', logo: 'tidak', penutup: null })).rejects.toMatchObject({ code: 'EDIT_INVALID' });
  }, 120_000);
});
