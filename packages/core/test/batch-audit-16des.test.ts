// Audit Batch Remix 15 Des, keputusan owner 16 Des: Batch dikunci narasi saja, merek ruang kerja ke mesin,
// akun sendiri otomatis, peringatan berkalimat biasa, batas waktu Pisah mengikuti kemajuan, dibatalkan,
// perubahan daftar potongan yang dikecualikan (tanpa saling menimpa), cek gambar diam batch lama.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DIBATALKAN_PEMAKAI,
  type EngineConfig,
  type EngineStatus,
  batchExtras,
  peringatanView,
  prepareEngineJob,
  readEngineBatchView,
  readEngineStatus,
  readPenolakanBatch,
  runEngineJob,
  validateEngineJob,
} from '../src/storage/engine.js';
import { THUMBS_PER_CALL, cekBekuBatchLama, parseBatchList, readShotExclusions, readShotThumbs, setShotExclusions } from '../src/storage/engineLibrary.js';
import { isStorageError } from '../src/storage/errors.js';
import { writeJsonAtomic } from '../src/storage/jsonStore.js';
import { StorageService } from '../src/storage/service.js';
import { createProject, projectRel } from '../src/storage/workspace.js';
import { fixtureWorkspace } from './fixtures.js';
import { tempDir } from './helpers.js';

const code = async (fn: () => unknown) => {
  try {
    await fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? e.code : `RAW:${String(e)}`;
  }
};
const batchJob = (extra: Record<string, unknown> = {}, batch: Record<string, unknown> = {}) => ({ project_id: 'g', mode: 'batch', sources: [], preset: 'p', brief: {}, batch: { batch: 'b1', jumlah: 3, ...batch }, ...extra });

describe('Batch Remix dikunci narasi saja (16 Des)', () => {
  it('audio_pilihan musik/keduanya ditolak; bawaan dan "vo" menjadi narasi saja; musik tanpa lisensi diabaikan', () => {
    expect(() => validateEngineJob(batchJob({ audio_pilihan: 'musik' }))).toThrow(/narasi saja/);
    expect(() => validateEngineJob(batchJob({ audio_pilihan: 'keduanya' }))).toThrow(/tanpa musik/);
    expect(validateEngineJob(batchJob()).audio_pilihan).toBe('vo');
    expect(validateEngineJob(batchJob({ audio_pilihan: 'vo' })).audio_pilihan).toBe('vo');
    const lama = validateEngineJob(batchJob({}, { izinkan_musik_tanpa_lisensi: true }));
    expect(lama.batch).not.toHaveProperty('izinkan_musik_tanpa_lisensi');
    // Generate tidak ikut dikunci.
    const S = [{ kunci: '$sumber', ref: { media_id: 'm_1', version_id: 'v_1' } }];
    expect(validateEngineJob({ project_id: 'g', mode: 'generate', sources: S, preset: 'p', brief: {}, audio_pilihan: 'musik' }).audio_pilihan).toBe('musik');
  });

  it('pesan galat Batch tanpa istilah teknis', () => {
    for (const [bad, cocok] of [
      [batchJob({}, { batch: '../x' }), /Nama batch/],
      [batchJob({}, { jumlah: 99 }), /Jumlah varian/],
      [batchJob({}, { akun_sendiri: ['bukan akun!'] }), /Akun sendiri/],
    ] as const)
      expect(() => validateEngineJob(bad)).toThrow(cocok);
  });
});

describe('merek ruang kerja; akun sendiri tidak diisi otomatis (A4, A5)', () => {
  it('job.json Batch memuat semua merek, tanpa mengisi akun_sendiri', async () => {
    const { ws } = await fixtureWorkspace();
    const svc = new StorageService(ws);
    await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS', handles: { tiktok: 'aysilla.id' } }, actor: 'user' });
    await svc.createBrand({ kit: { name: 'ALN Store', kode: 'ALN', handles: { tiktok: '@alnstore' } }, actor: 'user' });
    await createProject(ws, { project_id: 'g', name: 'Batch' });
    const s = await prepareEngineJob(ws, validateEngineJob(batchJob()));
    const job = JSON.parse(await fsp.readFile(path.join(ws.root, ...projectRel('g').split('/'), '06_ENGINE', s.job_id, 'job.json'), 'utf8'));
    expect(job.merek_ruang_kerja).toEqual(expect.arrayContaining([{ nama: 'Aysilla Factory', handle: '@aysilla.id', kode: 'AYS' }, { nama: 'ALN Store', handle: '@alnstore', kode: 'ALN' }]));
    expect(job).not.toHaveProperty('akun_sendiri');
    expect(job.audio_pilihan).toBe('vo');
    // Merek tanpa akun: tidak ada isian otomatis.
    const { ws: ws2 } = await fixtureWorkspace();
    await new StorageService(ws2).createBrand({ kit: { name: 'Polos', kode: 'PLS' }, actor: 'user' });
    const e2 = await batchExtras(ws2);
    expect(e2).not.toHaveProperty('akun_sendiri');
    expect(e2.merek_ruang_kerja).toEqual([{ nama: 'Polos', kode: 'PLS' }]);
  });
});

describe('peringatan per varian (A1, A2)', () => {
  it('blokir paling atas, path lokal dibuang, varian ⚠/UJI/rusak tidak ikut "Pilih semua"', () => {
    const v = peringatanView({
      qc_lulus: false,
      peringatan: [
        { level: 'info', jenis: 'potongan_berulang', pesan: 'Potongan X dipakai 2 kali.' },
        { level: 'block', jenis: 'logo_akun_lain', pesan: 'Ada video berlogo akun lain di D:\\mesin\\konten\\a.mp4. Pastikan akun itu milik merek ini.' },
        { level: 'warn', jenis: 'teks_bawaan', pesan: 'Ada tulisan bawaan.', detik: 3.2 },
        { level: 'ngawur', jenis: 'x y', pesan: 'Level dan jenis tak dikenal tetap aman.' },
        { level: 'warn', jenis: 'kosong', pesan: '   ' },
      ],
      kalimat_dibuang: [{ teks: 'Beli di toko lain', pesan: 'Kalimat dibuang karena menyebut merek lain.', kelompok: 'merek_lain', dari: 1, sampai: 2.5 }],
    });
    expect(v.peringatan.map((w) => w.level)).toEqual(['block', 'warn', 'warn', 'warn', 'info']);
    expect(v.peringatan[0]!.pesan).not.toContain('D:\\');
    expect(v.peringatan[2]!.jenis).toBe('lain');
    expect(v.kalimat_dibuang[0]).toMatchObject({ teks: 'Beli di toko lain', kelompok: 'merek_lain', dari: 1, sampai: 2.5 });
    expect(v.status_cek).toBe('gagal');
    expect(v.ikut_pilih_semua).toBe(false);
    expect(peringatanView({ qc_lulus: true, peringatan: [{ level: 'warn', jenis: 'teks_bawaan', pesan: 'Ada tulisan bawaan.' }] })).toMatchObject({ status_cek: 'perhatian', ikut_pilih_semua: true });
    expect(peringatanView({ qc_lulus: true })).toMatchObject({ status_cek: 'lulus', ikut_pilih_semua: true });
    // Batch lama (sebelum §34): hanya `teks`, tanpa `pesan` -> klik ⚠ tetap menampilkan satu kalimat biasa.
    const lama = peringatanView({ qc_lulus: false, peringatan: [{ teks: 'qc: cek_x gagal' }] });
    expect(lama.peringatan).toHaveLength(1);
    expect(lama.peringatan[0]!.pesan).toContain('versi lama');
    expect(peringatanView({ qc_lulus: false }).peringatan[0]!.pesan).toContain('versi lama');
    expect(peringatanView({ qc_lulus: true, bukan_iklan: true }).ikut_pilih_semua).toBe(false); // UJI
    expect(peringatanView({ qc_lulus: true, rusak: 'Durasi VO melebihi footage' }).ikut_pilih_semua).toBe(false);
  });

  it('tabel batch ke layar memuat alasan tingkat batch tanpa kode lama; penolakan terbaca dari rencana.json', async () => {
    const { ws } = await fixtureWorkspace();
    await createProject(ws, { project_id: 'g', name: 'Batch' });
    const id = 'AYS-20261216-001';
    const jdir = path.join(ws.root, ...projectRel('g').split('/'), '06_ENGINE', id);
    await fsp.mkdir(path.join(jdir, 'out'), { recursive: true });
    const status: EngineStatus = { schema: 'engine-status/1', job_id: id, project_id: 'g', mode: 'batch', state: 'ditolak', tahap: 'selesai', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: 2, exit_code: 2, alasan: 'Tidak ada varian.', lease_id: null };
    await writeJsonAtomic(path.join(jdir, 'status.json'), status);
    await writeJsonAtomic(path.join(jdir, 'out', 'rencana.json'), {
      status: 'ditolak',
      alasan: 'Tidak ada varian yang bisa dibuat. 1 narasi tidak dipakai.',
      rincian: { narasi_tidak_dipakai: [{ id: 'E', alasan: 'kode lama', pesan: 'Video E: semua kalimat kena aturan buang otomatis.', tindakan: 'Matikan centang buang otomatis.' }], calon_ditolak: [{ alasan: 'x', jumlah: 3, pesan: '3 calon ditolak.', tindakan: '' }], saran: ['Tambah video bahan baru.'] },
    });
    const p = await readPenolakanBatch(ws, 'g', id);
    expect(p).toEqual({
      alasan: 'Tidak ada varian yang bisa dibuat. 1 narasi tidak dipakai.',
      narasi_tidak_dipakai: [{ id: 'E', pesan: 'Video E: semua kalimat kena aturan buang otomatis.', tindakan: 'Matikan centang buang otomatis.' }],
      calon_ditolak: [{ jumlah: 3, pesan: '3 calon ditolak.', tindakan: '' }],
      saran: ['Tambah video bahan baru.'],
    });
    // Job yang tidak ditolak: tidak ada penolakan.
    await writeJsonAtomic(path.join(jdir, 'status.json'), { ...status, state: 'siap', exit_code: 0 });
    expect(await readPenolakanBatch(ws, 'g', id)).toBeNull();
    await writeJsonAtomic(path.join(jdir, 'out', 'batch.json'), {
      media: { a: 'D:\\x' },
      alasan_kurang: 'Hanya 2 dari 5 varian yang bisa dibuat.',
      vo_ditolak: [{ id: 'E', alasan: 'kode lama jangan tampil', pesan: 'Video E hanya dipakai sebagai gambar.', tindakan: '' }],
      calon_ditolak_pesan: [{ jumlah: 2, pesan: '2 calon ditolak.', tindakan: 'Tambah video.' }],
      saran_tindakan: ['Tambah narasi.'],
      musik_dilewati: [{ pesan: 'Musik rusak dilewati.' }],
      varian: [{ id: 'varian-001', qc_lulus: true, peringatan: [{ level: 'block', jenis: 'logo_akun_lain', pesan: 'Ada logo akun lain.' }] }],
    });
    const view = (await readEngineBatchView(ws, 'g', id)) as { media?: unknown; vo_ditolak: Record<string, unknown>[]; saran_tindakan: string[]; alasan_kurang: string; varian: { status_cek: string; ikut_pilih_semua: boolean; peringatan: { pesan: string }[] }[] };
    expect(view.media).toBeUndefined();
    expect(view.vo_ditolak).toEqual([{ id: 'E', pesan: 'Video E hanya dipakai sebagai gambar.', tindakan: '' }]);
    expect(view.alasan_kurang).toContain('2 dari 5');
    expect(view.varian[0]).toMatchObject({ status_cek: 'gagal', ikut_pilih_semua: false });
    expect(view.varian[0]!.peringatan[0]!.pesan).toBe('Ada logo akun lain.');
  });
});

describe('batas waktu mengikuti kemajuan, dibatalkan (A10, C7)', () => {
  /** Job menunggu buatan sendiri + mesin palsu yang mencetak kemajuan tiap 150 ms selama `lama` ms. */
  async function jalankan(mode: 'pisah' | 'batch', opts: { lama: number; timeout: number; batalSetelah?: number; hening?: boolean }) {
    const { ws } = await fixtureWorkspace();
    await createProject(ws, { project_id: 'g', name: 'Batch' });
    const id = 'AYS-20261216-002';
    const jdir = path.join(ws.root, ...projectRel('g').split('/'), '06_ENGINE', id);
    await fsp.mkdir(path.join(jdir, 'out'), { recursive: true });
    const status: EngineStatus = { schema: 'engine-status/1', job_id: id, project_id: 'g', mode, state: 'menunggu', tahap: 'mulai', persen: 0, pesan: '', created_at: 1, started_at: null, finished_at: null, exit_code: null, alasan: null, lease_id: 'lease-tak-ada' };
    await writeJsonAtomic(path.join(jdir, 'status.json'), status);
    await writeJsonAtomic(path.join(jdir, 'job.json'), { schema: 'engine-job/1', job_id: id, mode, batch: 'b1' });
    const dir = await tempDir();
    const script = path.join(dir, 'mesin.mjs');
    await fsp.writeFile(
      script,
      `import fs from 'node:fs'; import path from 'node:path';
const [, jdir] = process.argv.slice(2);
const lama = ${opts.lama}; const t0 = Date.now(); let i = 0;
if (${opts.hening ? "true" : "false"}) { process.stdout.write(JSON.stringify({ tahap: "stem_splitter", persen: 1, pesan: "Memisah suara 1" }) + "\\n"); await new Promise((r) => setTimeout(r, lama)); }
while (Date.now() - t0 < lama) { i++; process.stdout.write(JSON.stringify({ tahap: 'stem_splitter', persen: Math.min(99, i), pesan: 'Memisah suara ' + i }) + '\\n'); await new Promise((r) => setTimeout(r, 150)); }
fs.mkdirSync(path.join(jdir, 'out'), { recursive: true });
fs.writeFileSync(path.join(jdir, 'out', '${mode === 'pisah' ? 'pisah' : 'batch'}.json'), JSON.stringify({ hasil: [], varian: [] }));
`,
    );
    const cfg: EngineConfig = { root: dir, command: process.execPath, script, timeout_ms: opts.timeout };
    const ac = new AbortController();
    if (opts.batalSetelah) setTimeout(() => ac.abort(DIBATALKAN_PEMAKAI), opts.batalSetelah);
    await runEngineJob(ws, cfg, 'g', id, { signal: ac.signal });
    return readEngineStatus(ws, 'g', id);
  }

  it('Pisah yang masih ada kemajuan tidak dibunuh walau lewat batas; Batch biasa tetap dibatasi', async () => {
    const pisah = await jalankan('pisah', { lama: 1500, timeout: 600 });
    expect(pisah.state).toBe('siap');
    const batch = await jalankan('batch', { lama: 1500, timeout: 600 });
    expect(batch.state).toBe('gagal');
    expect(batch.alasan).toMatch(/terlalu lama/);
    expect(batch.alasan).not.toMatch(/\bkode\b|Traceback|[A-Z]:\\/);
  }, 30_000);

  it('Pisah yang berhenti menunjukkan kemajuan tetap dihentikan dengan pesan biasa', async () => {
    const s = await jalankan('pisah', { lama: 4000, timeout: 400, hening: true });
    expect(s.state).toBe('gagal');
    expect(s.alasan).toMatch(/terlalu lama.*tanpa kemajuan/);
  }, 30_000);

  it('dibatalkan pemakai berlabel dibatalkan, bukan gagal teknis', async () => {
    const s = await jalankan('batch', { lama: 5000, timeout: 60_000, batalSetelah: 500 });
    expect(s).toMatchObject({ state: 'gagal', alasan: 'Dibatalkan oleh pemakai.', dibatalkan: true });
  }, 30_000);
});

describe('daftar potongan dikecualikan tanpa saling menimpa (C5), gambar kecil 20 (C8)', () => {
  it('tambah/hapus diterapkan ke daftar terbaru; dua orang bersamaan tidak saling menghapus', async () => {
    const { ws } = await fixtureWorkspace();
    await setShotExclusions(ws, { batch: 'b1', shots: ['A#00'], actor: 'user' });
    const [x, y] = await Promise.all([setShotExclusions(ws, { batch: 'b1', tambah: ['B#00'], actor: 'user' }), setShotExclusions(ws, { batch: 'b1', tambah: ['C#00'], hapus: ['A#00'], actor: 'user' })]);
    expect(x.length).toBeGreaterThan(0);
    expect(y.length).toBeGreaterThan(0);
    expect(await readShotExclusions(ws, 'b1')).toEqual(['B#00', 'C#00']);
    expect(await code(() => setShotExclusions(ws, { batch: 'b1', shots: [], tambah: ['D#00'], actor: 'user' }))).toBe('EDIT_INVALID');
    expect(await code(() => setShotExclusions(ws, { batch: 'b1', tambah: ['bukan id!'], actor: 'user' }))).toBe('EDIT_INVALID');
    expect(await code(() => setShotExclusions(ws, { batch: 'b1', actor: 'user' }))).toBe('EDIT_INVALID');
    expect(await readShotExclusions(ws, 'b1')).toEqual(['B#00', 'C#00']);
  });

  it('file rusak tidak hilang diam-diam: salinannya disimpan sebelum ditimpa', async () => {
    const { ws } = await fixtureWorkspace();
    await setShotExclusions(ws, { batch: 'b2', shots: ['A#00'], actor: 'user' });
    const file = path.join(ws.root, '.motionstudio', 'engine-batch', 'b2.json');
    await fsp.writeFile(file, '{ rusak');
    const daftarSalinan = async () => (await fsp.readdir(path.dirname(file))).filter((n) => n.startsWith('b2.json.rusak-'));
    // Membaca (berkali-kali) tidak membuat salinan; hanya tulisan yang menyalin sekali sebelum menimpa.
    expect(await readShotExclusions(ws, 'b2')).toEqual([]);
    expect(await readShotExclusions(ws, 'b2')).toEqual([]);
    expect(await daftarSalinan()).toHaveLength(0);
    await setShotExclusions(ws, { batch: 'b2', shots: ['B#00'], actor: 'user' });
    expect(await daftarSalinan()).toHaveLength(1);
  });

  it('batas 20 gambar kecil per panggilan; id tidak sah ditolak', async () => {
    const root = await tempDir();
    const cfg: EngineConfig = { root, command: 'x', script: 'x', timeout_ms: 1000 };
    expect(THUMBS_PER_CALL).toBe(20);
    // Id yang bukan id potongan ditolak; daftar lebih dari 20 dipotong (bukan ditolak) supaya halaman lama tidak gagal.
    expect(await code(() => readShotThumbs(cfg, 'b1', ['bukan id']))).toBe('EDIT_INVALID');
  });
});

describe('daftar batch dari mesin + cek gambar diam batch lama', () => {
  it('membaca diubah_pada, pustaka_rusak, beku_dicek, peringatan; pustaka rusak tidak siap', () => {
    const [a, b] = parseBatchList(
      JSON.stringify({ batch: [{ batch: 'b-lama', footage: 2, shot_library: true, siap_batch: true, diubah_pada: 1700000000000, pustaka_rusak: false, beku_dicek: 0, peringatan: ['Bahan ini versi lama.', ''] }, { batch: 'b-rusak', footage: 2, shot_library: true, siap_batch: true, pustaka_rusak: true, peringatan: ['Daftar potongan rusak.'] }] }),
    );
    expect(a).toMatchObject({ diubah_pada: 1700000000000, pustaka_rusak: false, beku_dicek: 0, peringatan: ['Bahan ini versi lama.'], siap_batch: true });
    expect(b).toMatchObject({ pustaka_rusak: true, siap_batch: false, beku_dicek: null, diubah_pada: null });
  });

  async function setupBeku(shots: unknown[], extra: Record<string, unknown> = {}) {
    const root = await tempDir();
    const dir = path.join(root, 'konten', '2-dipisah', 'b1');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'shots.json'), JSON.stringify({ shots, ...extra }));
    const calls: string[][] = [];
    const spawnImpl = ((_cmd: string, args: string[]) => {
      calls.push(args);
      const handlers: Record<string, (c?: number) => void> = {};
      queueMicrotask(() => handlers.close?.(0));
      return { pid: undefined, stdout: { resume() {} }, stderr: { resume() {} }, on: (e: string, f: (c?: number) => void) => (handlers[e] = f), kill: () => true };
    }) as never;
    const cfg: EngineConfig = { root, command: 'py', script: path.join(root, 'pipeline', 'engine.py'), timeout_ms: 1000 };
    return { cfg, calls, spawnImpl };
  }

  it('menjalankan beku.py sekali untuk batch yang potongannya belum bertanda; dilewati bila sudah / sudah pernah gagal', async () => {
    const lama = await setupBeku([{ id: 'F1#00', footage: 'F1' }, { id: 'F2#00', footage: 'F2', beku: false }]);
    expect(await cekBekuBatchLama(lama.cfg, 'b1', { spawnImpl: lama.spawnImpl })).toBe('dicek');
    expect(lama.calls).toHaveLength(1);
    expect(lama.calls[0]![0]).toMatch(/pipeline[\\/]batch[\\/]beku\.py$/);
    expect(lama.calls[0]![1]).toBe('b1');
    const baru = await setupBeku([{ id: 'F1#00', footage: 'F1', beku: false }]);
    expect(await cekBekuBatchLama(baru.cfg, 'b1', { spawnImpl: baru.spawnImpl })).toBe('dilewati');
    const gagal = await setupBeku([{ id: 'F1#00', footage: 'F1' }], { beku_gagal: ['F1'] });
    expect(await cekBekuBatchLama(gagal.cfg, 'b1', { spawnImpl: gagal.spawnImpl })).toBe('dilewati');
    expect(gagal.calls).toHaveLength(0);
    // Batch yang belum punya Shot Library: bukan urusan cek ini.
    expect(await cekBekuBatchLama(lama.cfg, 'tidak-ada', { spawnImpl: lama.spawnImpl })).toBe('dilewati');
  });
});

describe('saran yang tidak bisa dijalankan dibuang (keputusan owner 16 Des: tidak ada tombol lepas bahan)', () => {
  it('penolakan dari mesin lama: "atau lepaskan bahan ..." hilang, sisanya utuh', async () => {
    const { ws } = await fixtureWorkspace();
    await createProject(ws, { project_id: 'g', name: 'Batch' });
    const id = 'AYS-20261216-002';
    const jdir = path.join(ws.root, ...projectRel('g').split('/'), '06_ENGINE', id);
    await fsp.mkdir(path.join(jdir, 'out'), { recursive: true });
    const status: EngineStatus = { schema: 'engine-status/1', job_id: id, project_id: 'g', mode: 'batch', state: 'ditolak', tahap: 'selesai', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: 2, exit_code: 2, alasan: 'Tidak ada varian.', lease_id: null };
    await writeJsonAtomic(path.join(jdir, 'status.json'), status);
    const lama = 'Tambah video bahan baru, atau lepaskan bahan dari batch lama yang tidak jadi dipakai.';
    await writeJsonAtomic(path.join(jdir, 'out', 'rencana.json'), { status: 'ditolak', alasan: 'x', rincian: { calon_ditolak: [{ jumlah: 2, pesan: 'Pembukanya sudah pernah dipakai.', tindakan: lama }], saran: [lama] } });
    const p = await readPenolakanBatch(ws, 'g', id);
    expect(p?.calon_ditolak[0]?.tindakan).toBe('Tambah video bahan baru.');
    expect(p?.saran).toEqual(['Tambah video bahan baru.']);
  });
});
