// PK-3: Pola tersimpan per brand — simpan / baca / ganti nama / ubah / hapus, batas 30 & nama unik,
// kunci revisi, pola bawaan lama, sound dilindungi Auto Trash, bertahan setelah workspace dibuka ulang,
// pola dari job `pola` mesin.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildIndex, holdersOf } from '../src/storage/deps.js';
import { engineJobDir } from '../src/storage/engine.js';
import { isStorageError } from '../src/storage/errors.js';
import { type Pola, POLA_LAMA_444 } from '../src/storage/pola.js';
import { polaDariJob, samaBrand, sampulDariJob } from '../src/storage/polaJob.js';
import { POLA_SIMPAN_LIMITS, bacaPolaTersimpan, cekSimpanPola, daftarPola, hapusPolaTersimpan, readPolaSimpan, simpanPola, ubahPolaTersimpan } from '../src/storage/polaSimpan.js';
import { importMedia } from '../src/storage/registry.js';
import { StorageService } from '../src/storage/service.js';
import { createProject, openWorkspace } from '../src/storage/workspace.js';
import { fixtureWorkspace, importShared } from './fixtures.js';

const code = async (fn: () => unknown) => {
  try {
    await fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? e.code : `RAW:${String(e)}`;
  }
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const pola = (...a: [number, number][]): Pola => ({ schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: 119.93, ketukan_mulai: 0, adegan: a.map(([j, d], i) => ({ id: `a${i + 1}`, jalan_ketukan: j, diam_ketukan: d })) });
const jd = (p: Pola) => p.adegan.map((a) => `${a.jalan_ketukan}-${a.diam_ketukan}`).join(' ');

async function siap() {
  const fx = await fixtureWorkspace();
  const svc = new StorageService(fx.ws);
  const brand = (await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' })).result;
  const lain = (await svc.createBrand({ kit: { name: 'ALN Store', kode: 'ALN' }, actor: 'user' })).result;
  return { ...fx, svc, brand: brand.brand_id, lain: lain.brand_id };
}

describe('PK-3 pola tersimpan per brand', () => {
  it('daftar kosong = hanya pola bawaan "Pola 4-4-4 (lama)"; simpan → muncul; bertahan setelah workspace dibuka ulang', async () => {
    const t = await siap();
    const awal = await daftarPola(t.ws, t.brand);
    expect(awal.revision).toBe(0);
    expect(awal.daftar.map((d) => [d.id, d.nama, d.bawaan, d.pola])).toEqual([[POLA_LAMA_444.id, 'Pola 4-4-4 (lama)', true, null]]);
    expect(awal.daftar[0]!.ringkas).toMatch(/jalan 4 ketukan, diam 4 ketukan/);
    const sound = await importShared(t.ws, t.src, 'kata-siapa-cowok-item');
    const { entri, file } = await simpanPola(t.ws, t.brand, { nama: ' Kemeja + Kulot ', catatan: 'dari video 24 Nov', pola: pola([2, 4], [4, 3]), sound }, 0);
    expect(entri).toMatchObject({ id: 'p-kemeja-kulot', nama: 'Kemeja + Kulot', catatan: 'dari video 24 Nov', sound, dibuat_oleh: 'user' });
    expect(file.revision).toBe(1);
    const d = await daftarPola(t.ws, t.brand);
    expect(d.daftar.map((x) => x.id)).toEqual([POLA_LAMA_444.id, 'p-kemeja-kulot']);
    expect(d.daftar[1]).toMatchObject({ bawaan: false, ketukan: 13, adegan: [{ no: 1, ketukan_ganti: 2 }, { no: 2, ketukan_mulai: 6 }] });
    // brand lain tidak melihatnya
    expect((await daftarPola(t.ws, t.lain)).daftar.map((x) => x.id)).toEqual([POLA_LAMA_444.id]);
    // "server dinyalakan ulang" = workspace dibuka lagi dari disk
    const baru = await openWorkspace(t.ws.root, { clock: t.clock });
    const lagi = await daftarPola(baru, t.brand);
    expect(lagi.revision).toBe(1);
    expect(lagi.daftar[1]).toMatchObject({ id: 'p-kemeja-kulot', nama: 'Kemeja + Kulot', sound });
    expect((await bacaPolaTersimpan(baru, t.brand, 'p-kemeja-kulot')).pola).toEqual(pola([2, 4], [4, 3]));
  });

  it('validasi: nama wajib / ≤60 huruf / unik tanpa beda huruf besar, pola tidak sah, sound tak dikenal, brand tak ada', async () => {
    const t = await siap();
    const sound = await importShared(t.ws, t.src);
    const ok = { nama: 'A', pola: pola([2, 4]), sound };
    await simpanPola(t.ws, t.brand, ok, 0);
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: '   ' }, 1))).toBe('EDIT_INVALID');
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 'x'.repeat(61) }, 1))).toBe('EDIT_INVALID');
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 123 }, 1))).toBe('EDIT_INVALID');
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 'a' }, 1))).toBe('EDIT_INVALID'); // kembar
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 'pola 4-4-4 (LAMA)' }, 1))).toBe('EDIT_INVALID'); // nama bawaan
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 'B', catatan: 'c'.repeat(201) }, 1))).toBe('EDIT_INVALID');
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 'B', pola: { ...pola([2, 0]) } }, 1))).toBe('EDIT_INVALID'); // tanpa diam
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 'B', pola: { ...pola([2, 4]), bpm: 'x' } as unknown as Pola }, 1))).toBe('EDIT_INVALID');
    expect(await code(() => simpanPola(t.ws, t.brand, { ...ok, nama: 'B', sound: { media_id: 'm_x', version_id: 'v_x' } }, 1))).toBe('EDIT_INVALID');
    expect(await code(() => simpanPola(t.ws, 'b-tidakada', { ...ok, nama: 'B' }, 0))).toBe('NOT_FOUND');
    expect(await code(() => simpanPola(t.ws, '../x', { ...ok, nama: 'B' }, 0))).toBe('EDIT_INVALID');
    expect((await readPolaSimpan(t.ws, t.brand)).pola).toHaveLength(1); // yang gagal tidak meninggalkan apa-apa
    // dua nama yang jadi id sama diberi akhiran
    const a = await simpanPola(t.ws, t.brand, { ...ok, nama: 'Ganti Baju!' }, 1);
    const b = await simpanPola(t.ws, t.brand, { ...ok, nama: 'ganti-baju' }, 2);
    expect([a.entri.id, b.entri.id]).toEqual(['p-ganti-baju', 'p-ganti-baju-2']);
  });

  it('kunci revisi: simpan / ubah / hapus dengan revisi lama → CONFLICT (409)', async () => {
    const t = await siap();
    const sound = await importShared(t.ws, t.src);
    await simpanPola(t.ws, t.brand, { nama: 'A', pola: pola([2, 4]), sound }, 0);
    expect(await code(() => simpanPola(t.ws, t.brand, { nama: 'B', pola: pola([2, 4]), sound }, 0))).toBe('CONFLICT');
    expect(await code(() => simpanPola(t.ws, t.brand, { nama: 'B', pola: pola([2, 4]), sound }, '1'))).toBe('CONFLICT');
    expect(await code(() => ubahPolaTersimpan(t.ws, t.brand, 'p-a', { nama: 'Z' }, 0))).toBe('CONFLICT');
    expect(await code(() => hapusPolaTersimpan(t.ws, t.brand, 'p-a', 0))).toBe('CONFLICT');
    expect((await readPolaSimpan(t.ws, t.brand)).pola.map((p) => p.nama)).toEqual(['A']);
  });

  it('maksimal 30 pola per brand', async () => {
    const t = await siap();
    const sound = await importShared(t.ws, t.src);
    for (let i = 0; i < POLA_SIMPAN_LIMITS.pola; i++) await simpanPola(t.ws, t.brand, { nama: `Pola ${i}`, pola: pola([2, 4]), sound }, i);
    expect(await code(() => simpanPola(t.ws, t.brand, { nama: 'Pola 30', pola: pola([2, 4]), sound }, 30))).toBe('EDIT_INVALID');
    // brand lain punya jatah sendiri
    expect(await code(() => simpanPola(t.ws, t.lain, { nama: 'Pola 30', pola: pola([2, 4]), sound }, 0))).toBe('OK');
    // hapus satu → bisa simpan lagi
    await hapusPolaTersimpan(t.ws, t.brand, 'p-pola-0', 30);
    expect(await code(() => simpanPola(t.ws, t.brand, { nama: 'Pola 30', pola: pola([2, 4]), sound }, 31))).toBe('OK');
  }, 60_000);

  it('ganti nama / catatan, geser ±1 ketukan, hapus & tambah adegan pada pola tersimpan; bertahan setelah dibuka ulang', async () => {
    const t = await siap();
    const sound = await importShared(t.ws, t.src);
    await simpanPola(t.ws, t.brand, { nama: 'A', pola: pola([2, 4], [4, 3], [5, 3]), sound }, 0);
    await simpanPola(t.ws, t.brand, { nama: 'B', pola: pola([2, 4]), sound }, 1);
    expect(await code(() => ubahPolaTersimpan(t.ws, t.brand, 'p-a', { nama: 'b' }, 2))).toBe('EDIT_INVALID'); // nama B sudah ada
    const r1 = await ubahPolaTersimpan(t.ws, t.brand, 'p-a', { nama: 'A baru', catatan: 'catatan baru', ubah: { geser: [{ id: 'g1', delta: 1 }], hapus: ['a2'], tambah: 1 } }, 2);
    expect(r1.entri).toMatchObject({ id: 'p-a', nama: 'A baru', catatan: 'catatan baru' });
    expect(jd(r1.entri.pola)).toBe('3-10 5-3 5-3'); // g1 → 3-3 ; hapus a2 → 3-10 ; tambah salinan a3 (5-3)
    expect(r1.file.revision).toBe(3);
    expect(await code(() => ubahPolaTersimpan(t.ws, t.brand, 'p-a', { ubah: { geser: [{ id: 'g1', delta: -1 }, { id: 'g1', delta: -1 }, { id: 'g1', delta: -1 }] } }, 3))).toBe('EDIT_INVALID'); // jalan 0
    expect(await code(() => ubahPolaTersimpan(t.ws, t.brand, 'p-tidak', { nama: 'x' }, 3))).toBe('NOT_FOUND');
    const baru = await openWorkspace(t.ws.root, { clock: t.clock });
    expect(jd((await bacaPolaTersimpan(baru, t.brand, 'p-a')).pola)).toBe('3-10 5-3 5-3');
    // peringatan bila lebih panjang dari sound
    const kecil = await ubahPolaTersimpan(t.ws, t.brand, 'p-b', { ubah: { tambah: 5 } }, 3);
    expect(Array.isArray(kecil.peringatan)).toBe(true);
  });

  it('hapus pola; "Pola 4-4-4 (lama)" tidak bisa diubah, dihapus, atau dibaca sebagai pola ketukan', async () => {
    const t = await siap();
    const sound = await importShared(t.ws, t.src);
    await simpanPola(t.ws, t.brand, { nama: 'A', pola: pola([2, 4]), sound }, 0);
    const f = await hapusPolaTersimpan(t.ws, t.brand, 'p-a', 1);
    expect(f.pola).toEqual([]);
    expect(f.revision).toBe(2);
    expect(await code(() => hapusPolaTersimpan(t.ws, t.brand, 'p-a', 2))).toBe('NOT_FOUND');
    expect(await code(() => hapusPolaTersimpan(t.ws, t.brand, POLA_LAMA_444.id, 2))).toBe('EDIT_INVALID');
    expect(await code(() => ubahPolaTersimpan(t.ws, t.brand, POLA_LAMA_444.id, { nama: 'x' }, 2))).toBe('EDIT_INVALID');
    expect(await code(() => bacaPolaTersimpan(t.ws, t.brand, POLA_LAMA_444.id))).toBe('EDIT_INVALID');
    expect((await daftarPola(t.ws, t.brand)).daftar.map((d) => d.id)).toEqual([POLA_LAMA_444.id]); // selalu ada
  });

  it('sound pola dilindungi Auto Trash (indeks dependensi: brand, slot pola); media proyek disalin ke media bersama', async () => {
    const t = await siap();
    await createProject(t.ws, { project_id: 'p1', name: 'P1' });
    const f = path.join(t.src, 'contoh.mp4');
    await fsp.writeFile(f, 'video-contoh-proyek');
    const imp = await importMedia(t.ws, { sourcePath: f, scope: { kind: 'project', project_id: 'p1' }, actor: 'user' });
    const dariProyek = { media_id: imp.media.media_id, version_id: imp.version.version_id };
    const { entri } = await simpanPola(t.ws, t.brand, { nama: 'A', pola: pola([2, 4]), sound: dariProyek }, 0);
    expect(entri.sound.version_id).not.toBe(dariProyek.version_id); // salinan bersama
    expect(entri.nama_sound).toBe('contoh.mp4');
    const reg = JSON.parse(await fsp.readFile(path.join(t.ws.root, '.motionstudio', 'registry.json'), 'utf8'));
    expect(reg.media[entri.sound.media_id].scope.kind).toBe('shared');
    const idx = await buildIndex(t.ws);
    if (!idx.ok) throw new Error(idx.errors.join());
    expect(holdersOf(idx.index, entri.sound.version_id)).toEqual([{ kind: 'brand', brand_id: t.brand, slot: 'pola' }]);
    // simpan lagi dari media proyek yang sama → isi sama dipakai ulang (tidak menumpuk salinan)
    const lagi = await simpanPola(t.ws, t.brand, { nama: 'B', pola: pola([2, 4]), sound: dariProyek }, 1);
    expect(lagi.entri.sound).toEqual(entri.sound);
    // dihapus semua → tak lagi dipegang
    await hapusPolaTersimpan(t.ws, t.brand, 'p-a', 2);
    await hapusPolaTersimpan(t.ws, t.brand, 'p-b', 3);
    const idx2 = await buildIndex(t.ws);
    if (!idx2.ok) throw new Error(idx2.errors.join());
    expect(holdersOf(idx2.index, entri.sound.version_id)).toEqual([]);
  });

  it('file pola rusak ditolak (tidak dipercaya diam-diam)', async () => {
    const t = await siap();
    const sound = await importShared(t.ws, t.src);
    await simpanPola(t.ws, t.brand, { nama: 'A', pola: pola([2, 4]), sound }, 0);
    const file = path.join(t.ws.root, '.motionstudio', 'beatspot-pola', `${t.brand}.json`);
    const j = JSON.parse(await fsp.readFile(file, 'utf8'));
    j.pola[0].pola.adegan[0].jalan_ketukan = 99;
    await fsp.writeFile(file, JSON.stringify(j));
    expect(await code(() => readPolaSimpan(t.ws, t.brand))).toBe('EDIT_INVALID');
    await fsp.writeFile(file, '{rusak');
    expect(await code(() => readPolaSimpan(t.ws, t.brand))).toBe('WORKSPACE_INVALID');
  });
});

describe('PK-3 pola dari job pola mesin', () => {
  const baca = {
    schema: 'beatspot-pola-baca/1',
    video: { durasi: 23.43 },
    tempo: { bpm: 119.93 },
    ketukan_mulai: 0,
    adegan: [2, 10, 18, 26, 34, 42].map((g, i) => ({ ketukan_mulai: i === 0 ? 0 : [6, 13, 21, 29, 38][i - 1], ketukan_ganti: g, ketukan_akhir: [6, 13, 21, 29, 38, 45][i] })),
    potongan_semu: [{ id: 's1', detik: 11.67, ketukan: 22, adegan: 4 }],
  };
  async function jobPola(t: Awaited<ReturnType<typeof siap>>, opts: { mode?: string; state?: string; tanpaHasil?: boolean } = {}) {
    await createProject(t.ws, { project_id: 'p1', name: 'P1' });
    const f = path.join(t.src, 'video-contoh.mp4');
    await fsp.writeFile(f, 'isi-video-contoh');
    const imp = await importMedia(t.ws, { sourcePath: f, scope: { kind: 'project', project_id: 'p1' }, actor: 'user' });
    const job = 'AYS-20261215-001';
    const dir = engineJobDir(t.ws, 'p1', job);
    await fsp.mkdir(path.join(dir, 'out', 'pola'), { recursive: true });
    await fsp.writeFile(path.join(dir, 'job.json'), JSON.stringify({ schema: 'engine-job/1', job_id: job, mode: opts.mode ?? 'pola' }));
    await fsp.writeFile(path.join(dir, 'status.json'), JSON.stringify({ schema: 'engine-status/1', state: opts.state ?? 'siap' }));
    await fsp.writeFile(path.join(dir, 'refs.json'), JSON.stringify({ schema: 'engine-refs/1', refs: { '$sumber:contoh': { media_id: imp.media.media_id, version_id: imp.version.version_id } } }));
    if (!opts.tanpaHasil) await fsp.writeFile(path.join(dir, 'out', 'pola.json'), JSON.stringify(baca));
    await fsp.writeFile(path.join(dir, 'out', 'pola', 'sampul.jpg'), PNG);
    return { job, ref: { media_id: imp.media.media_id, version_id: imp.version.version_id } };
  }

  it('polaDariJob membaca out/pola.json (video contoh asli: 2-4 4-3 5-3 5-3 5-4 4-3) dan menyimpan pola + sound + sampul', async () => {
    const t = await siap();
    const { job, ref } = await jobPola(t);
    const r = await polaDariJob(t.ws, 'p1', job);
    expect(jd(r.pola)).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    expect(r.sound).toEqual(ref);
    const sampul = await sampulDariJob(t.ws, 'p1', job);
    expect(sampul).not.toBeNull();
    const s = await simpanPola(t.ws, t.brand, { nama: 'Video 24 Nov', pola: r.pola, sound: r.sound, sampul, dari_job: { project_id: 'p1', job_id: job } }, 0);
    expect(s.entri.dari_job).toEqual({ project_id: 'p1', job_id: job });
    expect(s.entri.sampul).toEqual(sampul);
    // pecah potongan semu s1
    expect(jd((await polaDariJob(t.ws, 'p1', job, { pecah: ['s1'] })).pola)).toBe('2-4 4-3 5-3 1-0 4-3 5-4 4-3');
    // polaDariJob sendiri tidak menyalin sampul (disalin terpisah sesudah semua pengecekan lolos)
    expect('sampul' in (await polaDariJob(t.ws, 'p1', job))).toBe(false);
  });

  it('tahap 2: adegan hasil baca harus bersambung (bertumpuk / berselang ditolak), brand video contoh dicek', async () => {
    const t = await siap();
    const rusak = (ubah: (a: Record<string, unknown>[]) => void) => {
      const b = structuredClone(baca) as { adegan: Record<string, unknown>[] };
      ubah(b.adegan);
      return b;
    };
    const { polaDariBaca } = await import('../src/storage/pola.js');
    expect(() => polaDariBaca(baca)).not.toThrow();
    // bertumpuk: adegan 2 mulai sebelum adegan 1 berakhir
    expect(() => polaDariBaca(rusak((a) => { a[1]!.ketukan_mulai = (a[0]!.ketukan_akhir as number) - 1; }))).toThrow(/tidak bersambung/);
    // berselang: ada celah
    expect(() => polaDariBaca(rusak((a) => { a[2]!.ketukan_mulai = (a[1]!.ketukan_akhir as number) + 1; }))).toThrow(/tidak bersambung/);
    // adegan 1 tidak mulai di ketukan awal global
    const b2 = structuredClone(baca) as { ketukan_mulai: number };
    b2.ketukan_mulai = 1;
    expect(() => polaDariBaca(b2)).toThrow(/adegan 1 tidak mulai/);
    // brand
    const { job } = await jobPola(t);
    const dasar = await polaDariJob(t.ws, 'p1', job);
    expect(dasar.brand_id).toBeTruthy();
    expect(() => samaBrand(dasar, dasar.brand_id!)).not.toThrow();
    expect(() => samaBrand(dasar, 'b-lain')).toThrow(/milik brand lain/);
  });

  it('permintaan simpan yang ditolak tidak menyalin apa pun ke media bersama', async () => {
    const t = await siap();
    const { job } = await jobPola(t);
    const jumlahBersama = async () => Object.values((await (await import('../src/storage/registry.js')).loadRegistry(t.ws)).media).filter((m) => m.scope.kind === 'shared').length;
    const sebelum = await jumlahBersama();
    expect(await code(() => cekSimpanPola(t.ws, t.brand, '   ', 0))).toBe('EDIT_INVALID'); // nama kosong
    expect(await code(() => cekSimpanPola(t.ws, t.brand, 'Nama', 5))).toBe('CONFLICT'); // revisi salah
    const dasar = await polaDariJob(t.ws, 'p1', job);
    expect(await code(() => simpanPola(t.ws, t.brand, { nama: '', pola: dasar.pola, sound: dasar.sound, dari_job: { project_id: 'p1', job_id: job } }, 0))).toBe('EDIT_INVALID');
    expect(await code(() => simpanPola(t.ws, t.brand, { nama: 'Ok', pola: dasar.pola, sound: dasar.sound, dari_job: { project_id: 'p1', job_id: job } }, 9))).toBe('CONFLICT');
    expect(await jumlahBersama()).toBe(sebelum);
    await simpanPola(t.ws, t.brand, { nama: 'Pertama', pola: dasar.pola, sound: dasar.sound }, 0);
    const sesudahSimpan = await jumlahBersama();
    expect(await code(() => simpanPola(t.ws, t.brand, { nama: 'pertama', pola: dasar.pola, sound: dasar.sound }, 1))).toBe('EDIT_INVALID'); // nama kembar
    expect(await jumlahBersama()).toBe(sesudahSimpan);
  });

  it('tolak: job bukan mode pola, belum selesai, tanpa hasil, id tidak sah, proyek/job tidak ada', async () => {
    const a = await siap();
    const ja = await jobPola(a, { mode: 'outfit' });
    expect(await code(() => polaDariJob(a.ws, 'p1', ja.job))).toBe('EDIT_INVALID');
    const b = await siap();
    const jb = await jobPola(b, { state: 'berjalan' });
    expect(await code(() => polaDariJob(b.ws, 'p1', jb.job))).toBe('PRECONDITION');
    const c = await siap();
    const jc = await jobPola(c, { tanpaHasil: true });
    expect(await code(() => polaDariJob(c.ws, 'p1', jc.job))).toBe('PRECONDITION');
    expect(await code(() => polaDariJob(c.ws, 'p1', '../x'))).toBe('EDIT_INVALID');
    expect(await code(() => polaDariJob(c.ws, '../p1', jc.job))).toBe('EDIT_INVALID');
    expect(await code(() => polaDariJob(c.ws, 'p1', 'AYS-20261215-999'))).toBe('NOT_FOUND');
    expect(await code(() => polaDariJob(c.ws, 'p9', jc.job))).toBe('NOT_FOUND');
  });
});
