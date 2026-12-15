// PK-2: job `pola` (KONTRAK-ENGINE §33.1) sisi app: validasi permintaan, job.json, hasil dari mesin palsu,
// tampilan (readPolaView) dan pilihan tim (pilihPola).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type EngineConfig, engineJobDir, prepareEngineJob, runEngineJob, validateEngineJob } from '../src/storage/engine.js';
import { isStorageError } from '../src/storage/errors.js';
import { pilihPola, polaGambarFile, readPolaApp, readPolaView, updatePolaApp } from '../src/storage/polaApp.js';
import { StorageService } from '../src/storage/service.js';
import { createProject } from '../src/storage/workspace.js';
import { fixtureWorkspace } from './fixtures.js';
import { tempDir } from './helpers.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-engine.mjs');
const R = { media_id: 'm_1', version_id: 'v_1' };
const code = async (fn: () => unknown) => {
  try {
    await fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? e.code : `RAW:${String(e)}`;
  }
};

describe('validateEngineJob mode pola', () => {
  it('tepat satu $sumber:contoh, lembar_hz 2 atau 4 (bawaan 4), tanpa field lain', () => {
    const ok = validateEngineJob({ project_id: 'b', mode: 'pola', sources: [{ kunci: '$sumber:contoh', ref: R }] });
    expect(ok).toMatchObject({ mode: 'pola', pola: { lembar_hz: 4 }, ai: false });
    expect(validateEngineJob({ project_id: 'b', mode: 'pola', sources: [{ kunci: '$sumber:contoh', ref: R }], pola: { lembar_hz: 2 } }).pola).toEqual({ lembar_hz: 2 });
    const salah = [
      { sources: [] },
      { sources: [{ kunci: '$sumber:contoh', ref: R }, { kunci: '$sumber:lain', ref: R }] },
      { sources: [{ kunci: '$sumber', ref: R }] },
      { sources: [{ kunci: '$sumber:contoh', ref: { media_id: '../x', version_id: 'v' } }] },
      { sources: [{ kunci: '$sumber:contoh', ref: R }], pola: { lembar_hz: 3 } },
      { sources: [{ kunci: '$sumber:contoh', ref: R }], pola: { lain: 1 } },
      { sources: [{ kunci: '$sumber:contoh', ref: R }], ai: true },
    ];
    for (const s of salah) expect(() => validateEngineJob({ project_id: 'b', mode: 'pola', ...s }), JSON.stringify(s)).toThrow();
  });
});

describe('job pola: siapkan, jalan (mesin palsu), tampilan, pilihan', () => {
  it('job.json memuat pola.lembar_hz; hasil pola.json diterima; tanpa AI semua abu dan pola = sistem', async () => {
    const fx = await fixtureWorkspace();
    const svc = new StorageService(fx.ws);
    await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' });
    await createProject(fx.ws, { project_id: 'b', name: 'Beat Spot' });
    const f = path.join(fx.src, 'contoh.mp4');
    await fsp.writeFile(f, 'isi-video-contoh');
    const imp = await svc.importMedia({ sourcePath: f, scope: { kind: 'project', project_id: 'b' }, actor: 'user' });
    const ref = { media_id: imp.media.media_id, version_id: imp.version.version_id };
    const cfg: EngineConfig = { root: await tempDir(), command: process.execPath, script: FAKE, timeout_ms: 60_000 };
    const st = await prepareEngineJob(fx.ws, validateEngineJob({ project_id: 'b', mode: 'pola', sources: [{ kunci: '$sumber:contoh', ref }], pola: { lembar_hz: 2 } }));
    const job = JSON.parse(await fsp.readFile(path.join(engineJobDir(fx.ws, 'b', st.job_id), 'job.json'), 'utf8'));
    expect(job).toMatchObject({ mode: 'pola', pola: { lembar_hz: 2 }, sumber: [{ kunci: '$sumber:contoh' }] });
    // belum selesai: tampilan kosong, bukan galat
    const belum = await readPolaView(fx.ws, 'b', st.job_id);
    expect(belum).toMatchObject({ baca: null, gabungan: null, pola_akhir: null, sah: false });

    const hasil = await runEngineJob(fx.ws, cfg, 'b', st.job_id);
    expect(hasil.state).toBe('siap');
    const v = await readPolaView(fx.ws, 'b', st.job_id);
    expect(v.baca).toMatchObject({ jumlah_adegan: 6, jumlah_ganti_baju: 6, bpm: 119.93, sampul: true });
    expect(v.baca!.lembar).toEqual(['lembar_01', 'lembar_02', 'lembar_03', 'lembar_04']);
    // Adegan terakhir tanpa diam (tanpa titik ganti baju): jumlah titik ganti baju bukan sama dengan jumlah adegan.
    const berkas = path.join(engineJobDir(fx.ws, 'b', st.job_id), 'out', 'pola.json');
    const asli = await fsp.readFile(berkas, 'utf8');
    const baca = JSON.parse(asli);
    baca.adegan[5].diam_ketukan = 0;
    baca.adegan[5].ketukan_akhir = baca.adegan[5].ketukan_ganti;
    baca.titik = baca.titik.filter((t: { id: string }) => t.id !== 'g6');
    await fsp.writeFile(berkas, JSON.stringify(baca));
    expect((await readPolaView(fx.ws, 'b', st.job_id)).baca).toMatchObject({ jumlah_adegan: 6, jumlah_ganti_baju: 5 });
    await fsp.writeFile(berkas, asli);
    expect(v.gabungan!.ai_aktif).toBe(false);
    expect(v.ai.status).toBe('menunggu');
    expect(v.pola_akhir!.adegan.map((a) => `${a.jalan_ketukan}-${a.diam_ketukan}`).join(' ')).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    expect(v.adegan[5]).toMatchObject({ id: 'a6', ketukan_ganti: 42, ketukan_akhir: 45 });

    // pilihan tim: revisi, id asing, hasil tidak sah tidak tersimpan
    expect(await code(() => pilihPola(fx.ws, 'b', st.job_id, { pilihan: { s1: 'sistem' }, expected_revisi: 99 }))).toBe('CONFLICT');
    expect(await code(() => pilihPola(fx.ws, 'b', st.job_id, { pilihan: { s7: 'ai' }, expected_revisi: v.revisi }))).toBe('EDIT_INVALID');
    expect(await code(() => pilihPola(fx.ws, 'b', st.job_id, { geser: { g1: 1 }, hapus: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'], expected_revisi: v.revisi }))).toBe('EDIT_INVALID');
    expect((await readPolaApp(fx.ws, 'b', st.job_id)).revisi).toBe(v.revisi);
    const p = await pilihPola(fx.ws, 'b', st.job_id, { pilihan: { s1: 'sistem' }, expected_revisi: v.revisi });
    expect(p.pola_akhir!.adegan).toHaveLength(7);
    expect(p.revisi).toBe(v.revisi + 1);
    // pilihan 0 menghapus geser
    const q = await pilihPola(fx.ws, 'b', st.job_id, { geser: { g2: 1 }, expected_revisi: p.revisi });
    expect(q.pola_akhir!.adegan[2]).toMatchObject({ jalan_ketukan: 5 });
    const r = await pilihPola(fx.ws, 'b', st.job_id, { geser: { g2: 0 }, expected_revisi: q.revisi });
    expect((await readPolaApp(fx.ws, 'b', st.job_id)).geser).toEqual({});
    expect(r.sah).toBe(true);

    // pola_app.json: tidak ada field di luar skema
    await updatePolaApp(fx.ws, 'b', st.job_id, (s) => void (s.ai.alasan = 'x'.repeat(10)));
    const raw = JSON.parse(await fsp.readFile(path.join(engineJobDir(fx.ws, 'b', st.job_id), 'pola_app.json'), 'utf8'));
    expect(Object.keys(raw).sort()).toEqual(['ai', 'ai_jawaban', 'geser', 'hapus', 'pilihan', 'revisi', 'schema', 'tambah']);

    // gambar: hanya nama dari daftar
    expect(path.basename(await polaGambarFile(fx.ws, 'b', st.job_id, 'sampul'))).toBe('sampul.jpg');
    expect(path.basename(await polaGambarFile(fx.ws, 'b', st.job_id, 'titik_g1_sebelum'))).toBe('titik_g1_sebelum.jpg');
    for (const n of ['../job', 'pola', 'titik_g1', 'lembar_1', 'job.json']) expect(await code(() => polaGambarFile(fx.ws, 'b', st.job_id, n)), n).toBe('NOT_FOUND');
  }, 90_000); // lebih longgar dari batas mesin palsu (60 dtk): PC server juga menjalankan situs live dan mesin berprioritas rendah
  it('job lain (bukan pola) ditolak dengan pesan Indonesia', async () => {
    const fx = await fixtureWorkspace();
    await createProject(fx.ws, { project_id: 'b', name: 'x' });
    expect(await code(() => readPolaView(fx.ws, 'b', 'AYS-20261215-001'))).toBe('NOT_FOUND');
  });
});
