import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { StorageService, type Workspace, engineJobDir, readProject } from '../src/core.js';
import { MT2_GAMBAR_KOSONG, type Mt2CatatanKeputusan, type Mt2Karakter, type Mt2ProyekRingkas, type Mt2ProyekView, type Mt2Variasi } from '../src/mt2/kontrak.js';
import { PUSTAKA_KOSONG, fileKarakter, fileLokasi, fileProyek, musikPath, tulisJson } from '../src/mt2/simpan.js';
import { hitungLangkah } from '../src/mt2/tampilan.js';
import { siapkanMt2 } from './mt2/bantu.js';

const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const adaFfmpeg = (() => {
  try {
    execFileSync(FFMPEG, ['-version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
})();

type Uji = Awaited<ReturnType<typeof siapkanMt2>>;
const JOB = 'TR-20261215-001';

async function proyekBaru(t: Uji, brand = 'b1'): Promise<string> {
  const r = await t.panggil<{ proyek: Mt2ProyekView }>('POST', '/api/mt2/proyek', { nama: 'Uji proyek', brand_id: brand });
  return r.proyek.inti.project_id;
}

/** A transfer job folder as the engine leaves it (status, scenes, one frame per scene, the reference). */
async function tulisJob(ws: Workspace, pid: string, jobId: string, o: { state: 'menunggu' | 'siap' | 'gagal'; mode?: string; ref?: { media_id: string; version_id: string }; jumlah?: number; durasi?: number }): Promise<void> {
  const dir = engineJobDir(ws, pid, jobId);
  await fsp.mkdir(path.join(dir, 'out', 'adegan'), { recursive: true });
  await tulisJson(path.join(dir, 'status.json'), { schema: 'engine-status/1', job_id: jobId, project_id: pid, mode: o.mode ?? 'transfer', state: o.state, tahap: 'x', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: 2, exit_code: 0, alasan: null, lease_id: null });
  if (o.ref) await tulisJson(path.join(dir, 'refs.json'), { schema: 'engine-refs/1', brand_id: 'b1', refs: { $sumber: o.ref } });
  if (o.state !== 'siap') return;
  const jumlah = o.jumlah ?? 3;
  const adegan = Array.from({ length: jumlah }, (_, i) => ({ no: i + 1, dari: i * 2, sampai: i * 2 + 2, durasi: 2, gambar: `adegan/${String(i + 1).padStart(2, '0')}.jpg`, prompt_gambar: `Adegan ${i + 1}: model berpose`, prompt_gerak: `Gerak ${i + 1}` }));
  await tulisJson(path.join(dir, 'out', 'transfer.json'), { schema: 'engine-transfer/1', status: 'siap', referensi: 'ref.mp4', durasi: o.durasi ?? jumlah * 2, produk: 'Uji', adegan, catatan: '' });
  for (const a of adegan) await fsp.writeFile(path.join(dir, 'out', a.gambar), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`POSE${a.no}`)]));
}

const karakterContoh = (id: string, brand: string): Mt2Karakter =>
  ({ schema: 'mt2-karakter/1', karakter_id: id, brand_id: brand, nama: 'Sinta', persetujuan_talent: true, foto_asli: { ...MT2_GAMBAR_KOSONG }, status: 'draf', revision: 1 }) as unknown as Mt2Karakter;

describe('MT2 proyek: buat, daftar, ambil, atur', () => {
  it('buat proyek = proyek Motion Studio fitur transfer + proyek.json; muncul di daftar (proyek biasa tidak)', async () => {
    const t = await siapkanMt2();
    const r = await t.panggil<{ proyek: Mt2ProyekView }>('POST', '/api/mt2/proyek', { nama: '  Video Hijab  ', brand_id: 'b1' });
    const inti = r.proyek.inti;
    expect(inti).toMatchObject({ schema: 'mt2-proyek/1', brand_id: 'b1', revision: 0, transfer_job_id: null, referensi: null, durasi_contoh: null, durasi_target: null, karakter_id: null, lokasi_ids: [], mesin_gambar: 'gpt_image' });
    expect(r.proyek.langkah.video).toBe('belum');
    expect(r.proyek.musik).toMatchObject({ pilihan: 'contoh', status: 'kosong' });
    const m = await readProject(t.ws, inti.project_id);
    expect(m).toMatchObject({ name: 'Video Hijab', fitur: 'transfer' });

    const daftar = (await t.panggil<{ proyek: Mt2ProyekRingkas[] }>('GET', '/api/mt2/proyek')).proyek;
    expect(daftar).toHaveLength(1); // the plain project "p1" of the helper is not an MT2 project
    expect(daftar[0]).toMatchObject({ project_id: inti.project_id, nama: 'Video Hijab', brand_id: 'b1', variasi_aktif: 0, hasil_siap: 0 });
    expect(daftar[0]!.langkah.video).toBe('belum');

    const satu = await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${inti.project_id}`);
    expect(satu.proyek.inti.project_id).toBe(inti.project_id);
    await expect(t.panggil('GET', '/api/mt2/proyek/tidak-ada')).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('GET', '/api/mt2/proyek/p1')).rejects.toMatchObject({ status: 404 });

    await expect(t.panggil('POST', '/api/mt2/proyek', { nama: '', brand_id: 'b1' })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', '/api/mt2/proyek', { nama: 'x', brand_id: '../etc' })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', '/api/mt2/proyek', { nama: 'x', brand_id: 'b1', lain: 1 })).rejects.toMatchObject({ status: 400 });
  });

  it('atur: revisi basi = 409, isian dicek, perubahan dicatat', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    await tulisJson(fileKarakter(t.ws, 'b1', 'sinta'), karakterContoh('sinta', 'b1'));
    await tulisJson(fileLokasi(t.ws, 'b1'), { ...PUSTAKA_KOSONG('b1'), lokasi: [{ lokasi_id: 'l1', nama: 'Kafe', jenis: 'dalam', asal: 'preset', preset_id: 'kafe', prompt: '', gambar: { ...MT2_GAMBAR_KOSONG }, favorit: false, created_at: 1 }] });
    const atur = (b: Record<string, unknown>) => t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/atur`, b);

    const a = (await atur({ expected_revision: 0, karakter_id: 'sinta', lokasi_ids: ['l1'], durasi_target: 15, mesin_gambar: 'nano_banana' })).proyek;
    expect(a.inti).toMatchObject({ revision: 1, karakter_id: 'sinta', lokasi_ids: ['l1'], durasi_target: 15, mesin_gambar: 'nano_banana' });
    expect(a.langkah.lokasi).toBe('selesai');
    expect(a.langkah.karakter).toBe('perlu_dicek');

    // A stale screen (revision 0) is refused, nothing changes.
    await expect(atur({ expected_revision: 0, durasi_target: 30 })).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect((await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek.inti.durasi_target).toBe(15);

    await expect(atur({ durasi_target: 30 })).rejects.toMatchObject({ status: 400 }); // no revision
    await expect(atur({ expected_revision: 1, durasi_target: 2 })).rejects.toMatchObject({ status: 422 });
    await expect(atur({ expected_revision: 1, durasi_target: 181 })).rejects.toMatchObject({ status: 422 });
    await expect(atur({ expected_revision: 1, durasi_target: 'lama' })).rejects.toMatchObject({ status: 400 });
    await expect(atur({ expected_revision: 1, karakter_id: 'hantu' })).rejects.toMatchObject({ status: 404 });
    await expect(atur({ expected_revision: 1, lokasi_ids: ['l1', 'l-gaib'] })).rejects.toMatchObject({ status: 404 });
    await expect(atur({ expected_revision: 1, lokasi_ids: ['l1', 'l1'] })).rejects.toMatchObject({ status: 400 });
    await expect(atur({ expected_revision: 1, mesin_gambar: 'dalle' })).rejects.toMatchObject({ status: 400 });
    await expect(atur({ expected_revision: 1, transfer_job_id: 'bukan-job' })).rejects.toMatchObject({ status: 400 });
    await expect(atur({ expected_revision: 1, transfer_job_id: JOB })).rejects.toMatchObject({ status: 404 });
    await expect(atur({ expected_revision: 1, rahasia: 1 })).rejects.toMatchObject({ status: 400 });
    expect((await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek.inti.revision).toBe(1);

    // null = follow the reference video again.
    const b = (await atur({ expected_revision: 1, durasi_target: null, karakter_id: null })).proyek;
    expect(b.inti).toMatchObject({ revision: 2, durasi_target: null, karakter_id: null });

    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan;
    expect(log.map((l) => l.apa)).toEqual(['proyek.mesin_gambar', 'proyek.durasi', 'proyek.durasi']);
    expect(log[1]).toMatchObject({ dari: null, jadi: 15, project_id: pid });
  });

  it('job transfer lain jenis ditolak 422; keputusan kosong = daftar kosong', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    await tulisJob(t.ws, pid, 'GN-20261215-001', { state: 'siap', mode: 'generate' });
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: 0, transfer_job_id: 'GN-20261215-001' })).rejects.toMatchObject({ status: 422 });
    expect((await t.panggil<{ keputusan: unknown[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan).toEqual([]);
  });
});

describe('MT2 proyek: sinkron job transfer + musik dari video contoh', () => {
  it.skipIf(!adaFfmpeg)('job selesai → referensi + durasi diisi sekali, musik diambil lewat FFmpeg, bisa didengar', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    // A real 2-second clip with a sine tone as the reference video.
    const video = path.join(t.dir, 'ref.mp4');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x90:r=10:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video], { windowsHide: true });
    const m = await new StorageService(t.ws).importMedia({ sourcePath: video, scope: { kind: 'shared' }, actor: 'user' });
    const ref = { media_id: m.media.media_id, version_id: m.version.version_id };

    // The job is still running: linking works, nothing is copied yet.
    await tulisJob(t.ws, pid, JOB, { state: 'menunggu', ref });
    const a = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: 0, transfer_job_id: JOB })).proyek;
    expect(a.inti).toMatchObject({ transfer_job_id: JOB, referensi: null, durasi_contoh: null });
    expect(a.langkah.video).toBe('berjalan');
    expect(a.musik.status).toBe('kosong');

    // The engine finishes: the next read copies the reference + length and starts the music.
    await tulisJob(t.ws, pid, JOB, { state: 'siap', ref, jumlah: 3 });
    const g = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(g.inti).toMatchObject({ referensi: ref, durasi_contoh: 6, transfer_job_id: JOB });
    expect(g.inti.revision).toBe(2);
    expect(g.langkah.video).toBe('selesai');
    expect(g.tugas.some((x) => x.jenis === 'musik')).toBe(true);
    await t.diam();

    const s = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(s.musik).toMatchObject({ pilihan: 'contoh', status: 'siap', alasan: null });
    expect(s.musik.durasi).toBeGreaterThan(1.5);
    expect(s.musik.durasi).toBeLessThan(2.6);
    expect(s.inti.revision).toBe(2); // reading again does not change anything
    expect((await fsp.stat(musikPath(t.ws, pid))).size).toBeGreaterThan(500);
    expect(s.tugas.filter((x) => x.jenis === 'musik')).toHaveLength(1);

    const dengar = await t.panggil<{ status: number; bytes: Buffer }>('GET', `/api/mt2/proyek/${pid}/musik/dengar`);
    expect(dengar.bytes.length).toBeGreaterThan(500);
    expect(dengar.bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');

    // "Ambil lagi" re-extracts (a new task), the file stays valid.
    const lagi = await t.panggil<{ proyek: Mt2ProyekView; tugas: { jenis: string }[] }>('POST', `/api/mt2/proyek/${pid}/musik/ambil`, {});
    expect(lagi.tugas).toHaveLength(1);
    expect(lagi.tugas[0]!.jenis).toBe('musik');
    await t.diam();
    expect((await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek.musik.status).toBe('siap');

    // Own music from the Media library: the same clip has a sound track, so it is accepted.
    const up = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/musik`, { pilihan: 'upload', ref })).proyek;
    expect(up.musik).toMatchObject({ pilihan: 'upload', status: 'siap', ref });
    expect(up.musik.durasi).toBeGreaterThan(1.5);
    const dengar2 = await t.panggil<{ bytes: Buffer }>('GET', `/api/mt2/proyek/${pid}/musik/dengar`);
    expect(dengar2.bytes.length).toBeGreaterThan(1000);
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/musik`, { pilihan: 'upload', ref: { media_id: 'm-gaib', version_id: 'v-gaib' } })).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/musik`, { pilihan: 'upload' })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/musik`, { pilihan: 'radio' })).rejects.toMatchObject({ status: 400 });

    // No music at all.
    const tanpa = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/musik`, { pilihan: 'tanpa' })).proyek;
    expect(tanpa.musik).toMatchObject({ pilihan: 'tanpa', status: 'siap', ref: null });
    await expect(t.panggil('GET', `/api/mt2/proyek/${pid}/musik/dengar`)).rejects.toMatchObject({ status: 404 });

    // Back to the reference's music: the extracted file is reused, no new task.
    const kembali = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/musik`, { pilihan: 'contoh' })).proyek;
    await t.diam();
    expect(kembali.musik.pilihan).toBe('contoh');
    expect((await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek.musik.status).toBe('siap');

    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan;
    expect(log.filter((l) => l.apa === 'musik.pilih').map((l) => l.jadi)).toEqual(['upload', 'tanpa', 'contoh']);
  });

  it('job gagal = langkah video gagal; musik tanpa video contoh tidak bisa diambil', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    await tulisJob(t.ws, pid, JOB, { state: 'gagal' });
    await t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: 0, transfer_job_id: JOB });
    const g = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(g.inti.durasi_contoh).toBeNull();
    expect(g.langkah.video).toBe('gagal');
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/musik/ambil`, {})).rejects.toMatchObject({ status: 422 });
  });

  it('video contoh tanpa suara: musik gagal dengan alasan yang jelas, bukan macet', async () => {
    if (!adaFfmpeg) return;
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    const video = path.join(t.dir, 'bisu.mp4');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x90:r=10:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { windowsHide: true });
    const m = await new StorageService(t.ws).importMedia({ sourcePath: video, scope: { kind: 'shared' }, actor: 'user' });
    const ref = { media_id: m.media.media_id, version_id: m.version.version_id };
    await tulisJob(t.ws, pid, JOB, { state: 'siap', ref });
    await t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: 0, transfer_job_id: JOB });
    await t.panggil('GET', `/api/mt2/proyek/${pid}`);
    await t.diam();
    const s = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(s.musik.status).toBe('gagal');
    expect(s.musik.alasan).toMatch(/tidak punya suara|Gagal mengambil musik/);
    expect(s.langkah.produk).not.toBe('selesai');
  });

  it('pengambilan musik yang tertinggal setelah server mulai ulang ditandai gagal', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    await tulisJson(fileProyek(t.ws, pid, 'musik'), { pilihan: 'contoh', status: 'mengambil', durasi: null, ref: null, alasan: null, diubah_at: 1 });
    const g = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(g.musik.status).toBe('gagal');
    expect(g.musik.alasan).toMatch(/mulai ulang/);
  });
});

describe('MT2 hitungLangkah', () => {
  const dasar = (): Omit<Mt2ProyekView, 'langkah'> => ({
    inti: { schema: 'mt2-proyek/1', project_id: 'p', brand_id: 'b', revision: 0, transfer_job_id: null, referensi: null, durasi_contoh: null, durasi_target: null, karakter_id: null, lokasi_ids: [], mesin_gambar: 'gpt_image', created_at: 1, updated_at: 1 },
    produk: [],
    musik: { pilihan: 'contoh', status: 'kosong', durasi: null, ref: null, alasan: null, diubah_at: null },
    variasi: [],
    adegan: [],
    potongan: [],
    hasil: [],
    tugas: [],
  });
  const variasi = (id: string): Mt2Variasi => ({ variasi_id: id, karakter_id: 'k', atasan_id: 'a', bawahan_id: 'b', lain_id: null, lokasi_id: 'l', aktif: true, asal: 'mesin' });
  const adegan = (v: string, kunci: string, status: 'siap' | 'gagal' | 'antre', keputusan: 'belum' | 'setuju') => ({ variasi_id: v, adegan_id: kunci.slice(1), kunci, gambar: { ...MT2_GAMBAR_KOSONG, status, versi: 1 }, keputusan, prompt: '' });
  const produk = (id: string, yakin: number, sumber: 'mesin' | 'manual') =>
    ({ produk_id: id, nama: id, jenis: 'atasan' as const, jenis_sumber: sumber, yakin, asal: 'upload' as const, katalog: null, warna_utama: null, gambar: { ...MT2_GAMBAR_KOSONG, status: 'siap' as const }, created_at: 1 });

  it('semua belum di proyek kosong', () => {
    expect(Object.values(hitungLangkah(dasar(), null, []))).toEqual(Array(8).fill('belum'));
  });

  it('video: job berjalan, gagal, selesai', () => {
    const v = dasar();
    v.inti.transfer_job_id = 'TR-1';
    expect(hitungLangkah(v, null, [], { transfer: 'berjalan' }).video).toBe('berjalan');
    expect(hitungLangkah(v, null, [], { transfer: 'gagal' }).video).toBe('gagal');
    expect(hitungLangkah(v, null, [], { transfer: 'ditolak' }).video).toBe('gagal');
    v.inti.durasi_contoh = 6;
    expect(hitungLangkah(v, null, [], { transfer: 'siap' }).video).toBe('selesai');
  });

  it('karakter tanpa muka: foto orang atau gambar badan sudah cukup (muka semua sudut tidak perlu)', () => {
    const v = dasar();
    v.inti.karakter_id = 'k';
    v.inti.wajah = 'tanpa';
    expect(hitungLangkah(v, 'draf', [], { badanSiap: true }).karakter).toBe('selesai');
    expect(hitungLangkah(v, 'draf', [], { badanSiap: false }).karakter).toBe('perlu_dicek');
    v.inti.wajah = 'pakai';
    expect(hitungLangkah(v, 'draf', [], { badanSiap: true }).karakter).toBe('perlu_dicek');
  });

  it('karakter: dipilih tapi belum terkunci = perlu dicek; terkunci = selesai; tugas jalan = berjalan', () => {
    const v = dasar();
    v.inti.karakter_id = 'k';
    expect(hitungLangkah(v, 'muka_siap', []).karakter).toBe('perlu_dicek');
    expect(hitungLangkah(v, 'terkunci', []).karakter).toBe('selesai');
    const tugas = { tugas_id: 't', jenis: 'badan' as const, jalur: 'ai' as const, project_id: null, brand_id: 'b', label: '', sasaran: 'karakter/k/badan/depan', state: 'jalan' as const, alasan: null, dibuat_at: 1, mulai_at: 1, selesai_at: null };
    expect(hitungLangkah(v, 'muka_siap', [tugas]).karakter).toBe('berjalan');
  });

  it('produk: butuh variasi aktif, tebakan ragu dipakai variasi = perlu dicek, musik menentukan', () => {
    const v = dasar();
    v.produk = [produk('a', 0.97, 'mesin'), produk('b', 0.9, 'mesin')];
    expect(hitungLangkah(v, null, []).produk).toBe('perlu_dicek'); // products but no variation yet
    v.variasi = [variasi('v1')];
    expect(hitungLangkah(v, null, []).produk).toBe('selesai');
    v.produk[0]!.yakin = 0.3;
    expect(hitungLangkah(v, null, []).produk).toBe('perlu_dicek'); // an unsure guess that a variation uses
    v.produk[0]!.jenis_sumber = 'manual';
    expect(hitungLangkah(v, null, []).produk).toBe('selesai');
    v.musik.status = 'mengambil';
    expect(hitungLangkah(v, null, []).produk).toBe('berjalan');
    v.musik.status = 'gagal';
    expect(hitungLangkah(v, null, []).produk).toBe('perlu_dicek');
  });

  it('gambar adegan: belum, berjalan, gagal, perlu dicek, selesai (hanya bila semua adegan sekarang punya gambar)', () => {
    const v = dasar();
    v.variasi = [variasi('v1'), variasi('v2')];
    const ket = { transfer: 'siap' as const, kunciAdegan: ['a1', 'a2'] };
    expect(hitungLangkah(v, null, [], ket).adegan).toBe('belum');
    v.adegan = [adegan('v1', 'a1', 'siap', 'setuju'), adegan('v1', 'a2', 'siap', 'setuju')];
    expect(hitungLangkah(v, null, [], ket).adegan).toBe('perlu_dicek'); // v2 has no pictures yet
    v.adegan.push(adegan('v2', 'a1', 'siap', 'setuju'), adegan('v2', 'a2', 'siap', 'belum'));
    expect(hitungLangkah(v, null, [], ket).adegan).toBe('perlu_dicek'); // one not approved
    v.adegan[3]!.keputusan = 'setuju';
    expect(hitungLangkah(v, null, [], ket).adegan).toBe('selesai');
    v.adegan.push(adegan('v1', 'a9', 'gagal', 'belum')); // a key the job no longer has is ignored
    expect(hitungLangkah(v, null, [], ket).adegan).toBe('selesai');
    v.adegan[1]!.gambar.status = 'gagal';
    expect(hitungLangkah(v, null, [], ket).adegan).toBe('gagal');
    const jalan = { tugas_id: 't', jenis: 'adegan' as const, jalur: 'ai' as const, project_id: 'p', brand_id: 'b', label: '', sasaran: 'v1/a2', state: 'antre' as const, alasan: null, dibuat_at: 1, mulai_at: null, selesai_at: null };
    v.tugas = [jalan];
    expect(hitungLangkah(v, null, [], ket).adegan).toBe('berjalan');
  });
});
