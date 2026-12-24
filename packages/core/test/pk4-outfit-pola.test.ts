// PK-4 (sisi app, inti): aturan `outfit` mode pola (KONTRAK-ENGINE §33.4 / RANCANGAN 4.4) — validateOutfitSettings,
// validateEngineJob (batas 15 footage hanya mode pola), pola_dari, pola.json ditulis server, label draf, logo otomatis.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { engineJobDir, LAMBAT_BAWAAN, LAMBAT_PILIHAN, OUTFIT_MAKS_FOOTAGE, OUTFIT_MAKS_FOOTAGE_POLA, validateEngineJob, validateOutfitSettings } from '../src/storage/engine.js';
import { isStorageError } from '../src/storage/errors.js';
import { labelDrafMesin } from '../src/storage/outfit.js';
import { validatePolaDari } from '../src/storage/outfitPola.js';
import type { Pola } from '../src/storage/pola.js';
import { createProject } from '../src/storage/workspace.js';
import { fixtureWorkspace } from './fixtures.js';

const code = (fn: () => unknown) => {
  try {
    fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? `${e.code}:${e.message}` : `RAW:${String(e)}`;
  }
};
const ref = (i: number) => ({ media_id: `m_${i}`, version_id: `v_${i}` });
const sumber = (n: number) => [...Array.from({ length: n }, (_, i) => ({ kunci: `$sumber:f${i + 1}`, ref: ref(i + 1) })), { kunci: '$sumber:snd', ref: ref(99) }];
const keys = (n: number) => sumber(n).map((s) => s.kunci);
const pola = (...a: [number, number][]): Pola => ({ schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: 119.93, ketukan_mulai: 2, adegan: a.map(([j, d], i) => ({ id: `a${i + 1}`, jalan_ketukan: j, diam_ketukan: d })) });
const P3 = pola([2, 4], [4, 0], [5, 3]);
const adegan3 = [{ id: 'a1', footage: 'f1' }, { id: 'a2', footage: 'f2' }, { id: 'a3', footage: 'f1' }];
const dasar = { sound: '$sumber:snd', model_sendiri: true, pola_data: P3, adegan: adegan3 };

describe('PK-4 validateOutfitSettings mode pola', () => {
  it('menerima pola lengkap, mengisi bawaan, dan menulis pola.json sebagai rujukan', () => {
    const o = validateOutfitSettings({ ...dasar, kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: null } }, logo_pola: 'kiri_kanan', penutup: 'tanpa', mulai_gambar: false }, keys(2));
    expect(o).toMatchObject({ pola: 'pola.json', adegan: adegan3, kunci: ['a1'], logo_pola: 'kiri_kanan', penutup: 'tanpa', mulai_gambar: false });
    expect(o.pola_data).toEqual(P3);
    // Dibaca dari job.json (tanpa pola_data): cukup `pola: 'pola.json'`.
    const lagi = validateOutfitSettings({ sound: '$sumber:snd', model_sendiri: true, pola: 'pola.json', adegan: adegan3 }, keys(2));
    expect(lagi.pola).toBe('pola.json');
    expect(lagi.pola_data).toBeUndefined();
    for (const lp of ['kiri_tengah_kanan', 'kiri_kanan', 'tetap_kanan', 'mati']) expect(code(() => validateOutfitSettings({ ...dasar, logo_pola: lp }, keys(2)))).toBe('OK');
    for (const pn of ['brand', 'katalog', 'tanpa']) expect(code(() => validateOutfitSettings({ ...dasar, penutup: pn }, keys(2)))).toBe('OK');
  });

  it('pesan tolak untuk tim memakai nomor adegan, bukan id internal (a3)', () => {
    const pesan = (o: Record<string, unknown>) => code(() => validateOutfitSettings({ ...dasar, ...o }, keys(2)));
    expect(pesan({ kunci: ['a3'] })).toContain('Adegan 3 dikunci: pilih atasan dan bawahannya dulu');
    expect(pesan({ kunci: ['a2'], look: { a2: { atasan: 'kemeja/biru', bawahan: null } } })).toContain('Adegan 2 tidak ganti baju (diam 0 ketukan)');
    expect(pesan({ look: { a3: { atasan: null, bawahan: null } } })).toContain('Adegan 3: pilih atasan atau bawahan');
    expect(pesan({ look: { a3: { atasan: 'salah' } } })).toContain('Adegan 3: pilihan atasan tidak sah');
    expect(pesan({ target: { a3: 'ghoib' } })).toContain('Adegan 3: target harus utama atau semua');
    expect(pesan({ adegan: [{ id: 'a1', footage: 'f1' }, { id: 'zz', footage: 'f2' }, { id: 'a3', footage: 'f1' }] })).toContain('Adegan 2: id tidak sah');
  });

  it('ronde 4: pesan tolak lain juga tanpa id internal dan tanpa nama kolom teknis', () => {
    const pesan = (o: Record<string, unknown>) => code(() => validateOutfitSettings({ ...dasar, ...o }, keys(2)));
    const semua = [
      pesan({ look: { a9: { atasan: 'kemeja/biru', bawahan: null } } }),
      pesan({ target: { a9: 'utama' } }),
      pesan({ seed: -1 }),
      pesan({ logo_pola: 'aneh' }),
      pesan({ tahap: 'rakit' }),
    ];
    for (const m of semua) {
      expect(m).not.toMatch(/\ba9\b|outfit\.|siapkan_job|logo_pola|seed|[a-z]+_[a-z_]+/);
      expect(m).toMatch(/^(BAD_REQUEST|VALIDATION|INVALID)?[A-Z_]*:/);
    }
    expect(semua[0]).toContain('ada adegan yang tidak dikenal');
    expect(semua[3]).toContain('Pilihan pindah logo tidak dikenal');
    for (const o of [{ kunci: ['a3'] }, { look: { a3: { atasan: 'salah' } } }, { target: { a3: 'ghoib' } }]) expect(pesan(o)).not.toMatch(/\ba3\b|outfit\.look|outfit\.target/);
  });

  it('menolak yang salah (pesan bahasa Indonesia, EDIT_INVALID)', () => {
    const salah: [string, Record<string, unknown>][] = [
      ['adegan beda jumlah', { ...dasar, adegan: adegan3.slice(0, 2) }],
      ['id adegan beda', { ...dasar, adegan: [{ id: 'a1', footage: 'f1' }, { id: 'a3', footage: 'f2' }, { id: 'a2', footage: 'f1' }] }],
      ['id kembar', { ...dasar, adegan: [{ id: 'a1', footage: 'f1' }, { id: 'a1', footage: 'f2' }, { id: 'a3', footage: 'f1' }] }],
      ['id jelek', { ...dasar, adegan: [{ id: 'x1', footage: 'f1' }, { id: 'a2', footage: 'f2' }, { id: 'a3', footage: 'f1' }] }],
      ['footage ghoib', { ...dasar, adegan: [{ id: 'a1', footage: 'f9' }, { id: 'a2', footage: 'f2' }, { id: 'a3', footage: 'f1' }] }],
      ['footage = sound', { ...dasar, adegan: [{ id: 'a1', footage: 'snd' }, { id: 'a2', footage: 'f2' }, { id: 'a3', footage: 'f1' }] }],
      ['footage tidak dipakai', { ...dasar, adegan: [{ id: 'a1', footage: 'f1' }, { id: 'a2', footage: 'f1' }, { id: 'a3', footage: 'f1' }] }],
      ['adegan field lain', { ...dasar, adegan: [{ id: 'a1', footage: 'f1', x: 1 }, { id: 'a2', footage: 'f2' }, { id: 'a3', footage: 'f1' }] }],
      ['pola salah nama', { ...dasar, pola_data: undefined, pola: 'lain.json' }],
      ['adegan tanpa pola', { sound: '$sumber:snd', model_sendiri: true, adegan: adegan3 }],
      ['pola tanpa adegan', { sound: '$sumber:snd', model_sendiri: true, pola: 'pola.json' }],
      ['kunci tanpa look', { ...dasar, kunci: ['a1'] }],
      ['kunci look setengah', { ...dasar, kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru' } } }],
      ['kunci look kosong', { ...dasar, kunci: ['a1'], look: { a1: { atasan: null, bawahan: null } } }],
      ['kunci id asing', { ...dasar, kunci: ['a7'], look: { a7: { atasan: 'kemeja/biru', bawahan: null } } }],
      ['kunci kembar', { ...dasar, kunci: ['a1', 'a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: null } } }],
      ['kunci adegan diam 0', { ...dasar, kunci: ['a2'], look: { a2: { atasan: 'kemeja/biru', bawahan: null } } }],
      ['look id footage', { ...dasar, look: { f1: { atasan: 'kemeja/biru', bawahan: null } } }],
      ['logo_pola salah', { ...dasar, logo_pola: 'acak' }],
      ['penutup salah', { ...dasar, penutup: 'ghoib' }],
      ['mulai_gambar bukan bool', { ...dasar, mulai_gambar: 'tidak' }],
      ['pola_data jelek', { ...dasar, pola_data: { ...P3, bpm: 1 } }],
      ['pola_data id beda', { ...dasar, pola_data: { ...P3, adegan: P3.adegan.map((a) => ({ ...a, id: a.id === 'a3' ? 'a4' : a.id })) } }],
    ];
    for (const [nama, o] of salah) expect(code(() => validateOutfitSettings(o, keys(2))), nama).toMatch(/^EDIT_INVALID/);
  });

  it('field pola ditolak di mode lama (tanpa adegan)', () => {
    for (const k of [{ kunci: [] }, { logo_pola: 'mati' }, { penutup: 'brand' }, { mulai_gambar: false }]) expect(code(() => validateOutfitSettings({ sound: '$sumber:snd', model_sendiri: true, ...k }, keys(2))), JSON.stringify(k)).toMatch(/^EDIT_INVALID.*hanya untuk Ganti Outfit ikut pola/);
    expect(code(() => validateOutfitSettings({ sound: '$sumber:snd', model_sendiri: true, look: { f1: { atasan: 'kemeja/biru' } } }, keys(2)))).toBe('OK');
  });
});

describe('§33.10 melambat sebelum berhenti (lambat_ketukan)', () => {
  it('menerima 0 sampai 3, ikut ditulis ke pengaturan; job lama tanpa isian tidak mendapat field itu (= mati)', () => {
    expect(LAMBAT_PILIHAN).toEqual([0, 1, 2, 3]);
    expect(LAMBAT_BAWAAN).toBe(2);
    for (const n of [0, 1, 2, 3]) expect(validateOutfitSettings({ ...dasar, lambat_ketukan: n }, keys(2)).lambat_ketukan, String(n)).toBe(n);
    const lama = validateOutfitSettings({ ...dasar }, keys(2));
    expect('lambat_ketukan' in lama).toBe(false); // job lama: mesin membaca "tidak ada" = mati
    const dibaca = validateOutfitSettings({ sound: '$sumber:snd', model_sendiri: true, pola: 'pola.json', adegan: adegan3 }, keys(2));
    expect(dibaca.lambat_ketukan).toBeUndefined();
  });

  it('menolak nilai yang bukan 0 sampai 3 dengan kalimat sehari-hari, dan menolaknya di mode lama (tanpa adegan)', () => {
    for (const v of [-1, 4, 1.5, '2', true, null, NaN]) {
      const m = code(() => validateOutfitSettings({ ...dasar, lambat_ketukan: v }, keys(2)));
      expect(m, String(v)).toMatch(/^EDIT_INVALID:Pilihan melambat sebelum berhenti harus 0 sampai 3 ketukan/);
      expect(m).not.toMatch(/lambat_ketukan|outfit\./);
    }
    expect(code(() => validateOutfitSettings({ sound: '$sumber:snd', model_sendiri: true, lambat_ketukan: 2 }, keys(2)))).toMatch(/^EDIT_INVALID.*hanya untuk Ganti Outfit ikut pola/);
  });

  it('validateEngineJob meneruskan pilihan ke job mesin (outfit.lambat_ketukan)', () => {
    const job = validateEngineJob({ project_id: 'b', mode: 'outfit', sources: sumber(2), outfit: { ...dasar, lambat_ketukan: 3 } });
    expect(job.outfit?.lambat_ketukan).toBe(3);
  });
});

describe('PK-4 validateEngineJob outfit: batas footage', () => {
  const polaJob = (n: number) => {
    const p: Pola = { ...P3, adegan: Array.from({ length: n }, (_, i) => ({ id: `a${i + 1}`, jalan_ketukan: 2, diam_ketukan: 2 })) };
    return { project_id: 'b', mode: 'outfit', sources: sumber(n), outfit: { sound: '$sumber:snd', model_sendiri: true, pola_data: p, adegan: Array.from({ length: n }, (_, i) => ({ id: `a${i + 1}`, footage: `f${i + 1}` })) } };
  };
  it('mode pola sampai 15 footage; mode lama tetap maksimal 5', () => {
    expect(OUTFIT_MAKS_FOOTAGE_POLA).toBe(15);
    expect(OUTFIT_MAKS_FOOTAGE).toBe(5);
    expect(code(() => validateEngineJob(polaJob(15)))).toBe('OK');
    expect(code(() => validateEngineJob({ ...polaJob(15), sources: sumber(16), outfit: { ...polaJob(15).outfit, adegan: polaJob(15).outfit.adegan } }))).toMatch(/^EDIT_INVALID/);
    const lama = { project_id: 'b', mode: 'outfit', sources: sumber(6), outfit: { sound: '$sumber:snd', model_sendiri: true } };
    expect(code(() => validateEngineJob(lama))).toMatch(/^EDIT_INVALID.*1–5 footage/);
    expect(code(() => validateEngineJob({ ...lama, sources: sumber(5) }))).toBe('OK');
    // File yang sama dua kali tetap ditolak (pakai ulang lewat adegan, bukan lewat sumber ganda).
    const ganda = polaJob(3);
    ganda.sources = [{ kunci: '$sumber:f1', ref: ref(1) }, { kunci: '$sumber:f2', ref: ref(1) }, { kunci: '$sumber:f3', ref: ref(3) }, { kunci: '$sumber:snd', ref: ref(99) }];
    expect(code(() => validateEngineJob(ganda))).toMatch(/file yang sama/);
  });
});

describe('PK-4 pola_dari', () => {
  it('hanya job_id atau tersimpan, tidak ada angka', () => {
    expect(validatePolaDari({ job_id: 'AYS-20261215-001' })).toEqual({ job_id: 'AYS-20261215-001' });
    expect(validatePolaDari({ tersimpan: 'p-video-uji' })).toEqual({ tersimpan: 'p-video-uji' });
    for (const x of [null, [], 'a', {}, { job_id: 'x' }, { tersimpan: '../p' }, { tersimpan: 'lain' }, { job_id: 'AYS-20261215-001', adegan: [] }, { job_id: 'AYS-20261215-001', tersimpan: 'p-x' }, { adegan: [{ id: 'a1' }] }]) {
      expect(code(() => validatePolaDari(x)), JSON.stringify(x)).toMatch(/^EDIT_INVALID/);
    }
  });
});

describe('PK-4 label draf dan logo otomatis', () => {
  it('"Beat Spot" untuk Ganti Outfit ikut pola, tidak pernah "Beat Spot Spot"', async () => {
    const { ws } = await fixtureWorkspace();
    await createProject(ws, { project_id: 'b', name: 'B' });
    const tulis = async (jid: string, outfit: unknown) => {
      const d = engineJobDir(ws, 'b', jid);
      await fsp.mkdir(d, { recursive: true });
      await fsp.writeFile(path.join(d, 'job.json'), JSON.stringify({ mode: 'outfit', outfit }));
    };
    await tulis('AYS-20261215-001', { tahap: 'siapkan', pola: 'pola.json' });
    await tulis('AYS-20261215-002', { tahap: 'siapkan' });
    expect(await labelDrafMesin(ws, 'b', 'AYS-20261215-001', 'outfit')).toBe('Beat Spot');
    expect(await labelDrafMesin(ws, 'b', 'AYS-20261215-002', 'outfit')).toBe('Beat Spot Ganti Outfit'); // jalur lama tidak berubah
    expect(await labelDrafMesin(ws, 'b', 'AYS-20261215-099', 'outfit')).toBe('Beat Spot Ganti Outfit');
    expect(await labelDrafMesin(ws, 'b', 'AYS-20261215-001', 'beatspot')).toBe('Beat Spot');
    expect(await labelDrafMesin(ws, 'b', 'AYS-20261215-001', 'batch')).toBe('Batch Remix');
    for (const m of ['outfit', 'beatspot', 'batch', 'generate']) expect(await labelDrafMesin(ws, 'b', 'AYS-20261215-001', m)).not.toMatch(/Spot Spot/);
  });

  it('autoLogoOp tidak menambah logo kedua bila mesin sudah memasang logo per adegan', async () => {
    const { autoLogoOp } = await import('../src/storage/engine.js');
    const LOGO = ref(7);
    const kit = { outro: { ref: null }, aset: [], logo_otomatis: true, logo: { ref: LOGO, corner: 'tr' as const, size: 18, opacity: 1, show: 'sepanjang' as const } };
    const video = [{ op: 'add_clip', track_kind: 'video', media: ref(1), start_ms: 0, duration_ms: 4000 }];
    expect(autoLogoOp(kit as never, video)).not.toBeNull();
    const dgLogo = [...video, { op: 'add_clip', track_kind: 'overlay', media: LOGO, start_ms: 0, duration_ms: 2000, overlay: { pos: 'tl' } }, { op: 'add_clip', track_kind: 'overlay', media: LOGO, start_ms: 2000, duration_ms: 2000, overlay: { pos: 'tr' } }];
    expect(autoLogoOp(kit as never, dgLogo)).toBeNull();
  });
});
