import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { engineJobDir } from '../src/core.js';
import { ARAH_BADAN, MT2_GAMBAR_KOSONG, type Mt2CatatanKeputusan, type Mt2GambarAdegan, type Mt2Karakter, type Mt2MesinAi, type Mt2Perkiraan, type Mt2Produk, type Mt2ProyekView, type Mt2Tugas, Mt2MesinError, SUDUT_MUKA } from '../src/mt2/kontrak.js';
import { PUSTAKA_KOSONG, fileKarakter, fileLokasi, fileProyek, gambarKarakterPath, gambarLokasiPath, gambarProdukPath, simpanBerkas, tulisJson } from '../src/mt2/simpan.js';
import { pilihAcuan, rapikanPerintah, susunPrompt } from '../src/mt2/adegan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';

const JOB = 'TR-20261215-002';
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const tanda = (s: string) => Buffer.concat([PNG_SIG, Buffer.from(s)]);
const SIAP = { ...MT2_GAMBAR_KOSONG, status: 'siap' as const, sumber: 'mesin' as const, mesin: 'gpt_image' as const, model: 'm', versi: 1 };

interface Panggilan {
  mesin: string;
  prompt: string;
  ukuran: string;
  tags: string[];
  mime: string[];
}
/** A fake picture engine that records what it was asked and can be told to fail or wait. */
function mesinMerekam(o: { gagalKe?: number[]; tunggu?: boolean } = {}) {
  const rekam: Panggilan[] = [];
  let dimulai = 0;
  const mesin = mesinPalsu({
    buatGambar: async (i) => {
      dimulai++;
      const no = rekam.length + 1;
      rekam.push({ mesin: i.mesin, prompt: i.prompt, ukuran: i.ukuran, tags: i.acuan.map((a) => /(MUKA-\w+|BADAN-\w+|PRODUK-\w+|LOKASI-\w+|POSE\d|HASIL\d+)/.exec(a.bytes.toString('latin1'))?.[1] ?? '?'), mime: i.acuan.map((a) => a.mime) });
      if (o.tunggu)
        await new Promise<void>((_, tolak) => {
          if (i.signal?.aborted) tolak(new Mt2MesinError('Dibatalkan', 'batal'));
          i.signal?.addEventListener('abort', () => tolak(new Mt2MesinError('Dibatalkan', 'batal')));
        });
      if (o.gagalKe?.includes(no)) throw new Mt2MesinError('Kunci ditolak penyedia', 'key');
      return { bytes: tanda(`HASIL${no}`), mime: 'image/png', model: 'gpt-image-1' };
    },
  });
  return { mesin: mesin as Mt2MesinAi, rekam, dimulai: () => dimulai };
}

/** Steps 1–4 done: transfer job with 3 scenes, character, location, 2 tops + 1 bottom, 2 variations (v1, v2). */
async function siapkan(mesin?: Mt2MesinAi) {
  const t = await siapkanMt2(mesin ? { mesin } : {});
  const pid = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', '/api/mt2/proyek', { nama: 'Uji adegan', brand_id: 'b1' })).proyek.inti.project_id;
  // transfer job
  const dir = engineJobDir(t.ws, pid, JOB);
  await fsp.mkdir(path.join(dir, 'out', 'adegan'), { recursive: true });
  await tulisJson(path.join(dir, 'status.json'), { schema: 'engine-status/1', job_id: JOB, project_id: pid, mode: 'transfer', state: 'siap', tahap: 'x', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: 2, exit_code: 0, alasan: null, lease_id: null });
  const scenes = [1, 2, 3].map((n) => ({ no: n, dari: (n - 1) * 2, sampai: n * 2, durasi: 2, gambar: `adegan/0${n}.jpg`, prompt_gambar: `Adegan ${n}: model berpose`, prompt_gerak: `Gerak ${n}` }));
  await tulisJson(path.join(dir, 'out', 'transfer.json'), { schema: 'engine-transfer/1', status: 'siap', referensi: 'r.mp4', durasi: 6, produk: 'Uji', adegan: scenes, catatan: '' });
  for (const s of scenes) await fsp.writeFile(path.join(dir, 'out', s.gambar), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`POSE${s.no}`)]));
  // character with ready faces + body
  const sudut = { ...SIAP, kemiripan: 90 };
  await tulisJson(fileKarakter(t.ws, 'b1', 'sinta'), {
    schema: 'mt2-karakter/1',
    karakter_id: 'sinta',
    brand_id: 'b1',
    nama: 'Sinta',
    persetujuan_talent: true,
    foto_asli: { ...MT2_GAMBAR_KOSONG },
    muka: Object.fromEntries(SUDUT_MUKA.map((s) => [s, sudut])),
    badan: Object.fromEntries(ARAH_BADAN.map((a) => [a, SIAP])),
    atribut: { bentuk: 'sedang', tinggi_cm: 165, rambut: 'hijab', catatan: 'kulit sawo matang' },
    kemiripan_rata: 90,
    status: 'terkunci',
    dipakai: 0,
    revision: 1,
    created_at: 1,
    updated_at: 1,
  } as unknown as Mt2Karakter);
  for (const s of ['depan', 'serong_kiri', 'serong_kanan'] as const) await simpanBerkas(gambarKarakterPath(t.ws, 'b1', 'sinta', 'muka', s), tanda(`MUKA-${s}`));
  await simpanBerkas(gambarKarakterPath(t.ws, 'b1', 'sinta', 'badan', 'badan_penuh'), tanda('BADAN-penuh'));
  // location
  await tulisJson(fileLokasi(t.ws, 'b1'), { ...PUSTAKA_KOSONG('b1'), lokasi: [{ lokasi_id: 'l1', nama: 'Kafe', jenis: 'dalam', asal: 'preset', preset_id: 'kafe', prompt: '', gambar: SIAP, favorit: false, created_at: 1 }] });
  await simpanBerkas(gambarLokasiPath(t.ws, 'b1', 'l1'), tanda('LOKASI-l1'));
  // products
  const produk = (id: string, jenis: Mt2Produk['jenis'], nama: string): Mt2Produk => ({ produk_id: id, nama, jenis, jenis_sumber: 'manual', yakin: 1, asal: 'upload', katalog: null, warna_utama: null, gambar: { ...SIAP, sumber: 'manual', mesin: null }, created_at: 1 });
  await tulisJson(fileProyek(t.ws, pid, 'produk'), [produk('a1', 'atasan', 'Kemeja Putih'), produk('a2', 'atasan', 'Blouse Biru'), produk('b1', 'bawahan', 'Kulot Hitam')]);
  for (const id of ['a1', 'a2', 'b1']) await simpanBerkas(gambarProdukPath(t.ws, pid, id), tanda(`PRODUK-${id}`));
  await t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: 0, transfer_job_id: JOB, karakter_id: 'sinta', lokasi_ids: ['l1'] });
  const v = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/variasi/susun`, {})).proyek;
  expect(v.variasi.map((x) => x.variasi_id)).toEqual(['v1', 'v2']);
  const base = `/api/mt2/proyek/${pid}/adegan`;
  const perkiraan = async (b: Record<string, unknown> = {}) => (await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${base}/perkiraan`, b)).perkiraan;
  const buat = (b: Record<string, unknown>, token: unknown) => t.panggil<{ proyek: Mt2ProyekView; tugas: Mt2Tugas[] }>('POST', `${base}/buat`, { ...b, ...(token === undefined ? {} : { token }) });
  const lihat = async () => (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
  /** Estimate, approve and make in one go. */
  const jalankan = async (b: Record<string, unknown> = {}) => {
    const p = await perkiraan(b);
    const r = await buat(b, p.token);
    await t.diam();
    return { p, r, v: await lihat() };
  };
  return { t, pid, base, perkiraan, buat, lihat, jalankan };
}
const baris = (v: Mt2ProyekView, vid: string, kunci: string) => v.adegan.find((a) => a.variasi_id === vid && a.kunci === kunci)!;

describe('MT2 gambar adegan: biaya, urutan acuan, hasil', () => {
  it('tanpa persetujuan biaya ditolak 428; dengan persetujuan: satu gambar per variasi × adegan, acuan berurutan', async () => {
    const rek = mesinMerekam();
    const { t, pid, base, perkiraan, buat, lihat } = await siapkan(rek.mesin);

    const p = await perkiraan();
    expect(p).toMatchObject({ jenis: 'adegan', jumlah: 6, satuan: 'gambar', mesin: 'gpt_image', biaya: 4200, dalam_batas: true, rincian: '2 variasi × 3 adegan = 6 gambar' });

    await expect(buat({}, undefined)).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    await expect(buat({}, 'token-asal')).rejects.toMatchObject({ status: 428 });
    // An estimate for ONE variation does not approve making ALL of them.
    const satu = await perkiraan({ variasi_ids: ['v1'] });
    expect(satu.jumlah).toBe(3);
    await expect(buat({}, satu.token)).rejects.toMatchObject({ status: 428 });
    expect(rek.dimulai()).toBe(0);
    expect((await lihat()).adegan).toHaveLength(0);

    const r = await buat({}, p.token);
    expect(r.tugas).toHaveLength(6);
    expect(r.tugas.every((x) => x.jenis === 'adegan' && x.jalur === 'ai' && x.project_id === pid)).toBe(true);
    expect(r.tugas.map((x) => x.sasaran).sort()).toEqual(['v1/a1', 'v1/a2', 'v1/a3', 'v2/a1', 'v2/a2', 'v2/a3']);
    expect(r.proyek.adegan.every((a) => a.gambar.status === 'antre' || a.gambar.status === 'membuat' || a.gambar.status === 'siap')).toBe(true);
    await t.diam();
    await expect(buat({}, p.token)).rejects.toMatchObject({ status: 422 }); // nothing left to make (an approval is used once anyway)

    const v = await lihat();
    expect(rek.rekam).toHaveLength(6);
    expect(rek.rekam.every((x) => x.mesin === 'gpt_image' && x.ukuran === '1024x1536')).toBe(true);
    expect(v.adegan).toHaveLength(6);
    for (const a of v.adegan) expect(a).toMatchObject({ keputusan: 'belum', gambar: { status: 'siap', sumber: 'mesin', mesin: 'gpt_image', model: 'gpt-image-1', versi: 1, alasan: null } });
    expect(v.langkah.adegan).toBe('perlu_dicek');

    // Reference order: face angles, body, the products (top, bottom), location, then the scene's pose frame.
    const v1a1 = rek.rekam.find((x) => x.prompt.includes('Adegan 1') && x.tags.includes('PRODUK-a1'))!;
    expect(v1a1.tags).toEqual(['MUKA-depan', 'MUKA-serong_kiri', 'MUKA-serong_kanan', 'BADAN-penuh', 'PRODUK-a1', 'PRODUK-b1', 'LOKASI-l1', 'POSE1']);
    expect(v1a1.mime).toEqual(['image/png', 'image/png', 'image/png', 'image/png', 'image/png', 'image/png', 'image/png', 'image/jpeg']);
    const v2a3 = rek.rekam.find((x) => x.prompt.includes('Adegan 3') && x.tags.includes('PRODUK-a2'))!;
    expect(v2a3.tags.slice(-3)).toEqual(['PRODUK-b1', 'LOKASI-l1', 'POSE3']);
    expect(v2a3.tags).toContain('PRODUK-a2');

    // The prompt: scene text + locks, saved for "Lihat perintah AI".
    const row = baris(v, 'v1', 'a2');
    for (const kata of ['Adegan 2: model berpose', 'Sinta', 'hijab', 'kulit sawo matang', 'Kemeja Putih', 'Kulot Hitam', 'Kafe', 'sama persis']) expect(row.prompt).toContain(kata);
    expect(rek.rekam.map((x) => x.prompt)).toContain(row.prompt);

    // The picture is served and the ledger has one paid line per picture.
    const g = await t.panggil<{ bytes: Buffer }>('GET', `${base}/v1/a1/gambar`);
    expect(g.bytes.subarray(0, 8).equals(PNG_SIG)).toBe(true);
    expect(g.bytes.toString('latin1')).toMatch(/HASIL\d/);
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { jenis: string; ok: boolean; biaya: number; project_id: string });
    expect(buku).toHaveLength(6);
    expect(buku.every((b) => b.jenis === 'adegan' && b.ok && b.biaya === 700 && b.project_id === pid)).toBe(true);
    await expect(t.panggil('GET', `${base}/v1/a9/gambar`)).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('GET', `${base}/x/a1/gambar`)).rejects.toMatchObject({ status: 400 });
  });

  it('semua sudah siap = tidak ada yang perlu dibuat (422); hanya yang kurang yang dibuat', async () => {
    const rek = mesinMerekam();
    const { perkiraan, jalankan } = await siapkan(rek.mesin);
    await jalankan({ variasi_ids: ['v1'] });
    expect(rek.rekam).toHaveLength(3);
    const sisa = await perkiraan(); // only v2's three are missing
    expect(sisa.jumlah).toBe(3);
    await jalankan({ variasi_ids: ['v1', 'v2'] });
    expect(rek.rekam).toHaveLength(6);
    await expect(perkiraan()).rejects.toMatchObject({ status: 422 });
  });

  it('Nano Banana: mesin pilihan, maks 4 acuan dengan yang terpenting (muka, produk, pose) tetap ada; ganti mesin setelah perkiraan = 428', async () => {
    const rek = mesinMerekam();
    const { perkiraan, buat, jalankan, t } = await siapkan(rek.mesin);
    const pilihan = { item: [{ variasi_id: 'v1', kunci: 'a1' }], mesin: 'nano_banana' };
    const p = await perkiraan(pilihan);
    expect(p).toMatchObject({ mesin: 'nano_banana', biaya: 300, jumlah: 1 });
    await expect(buat({ ...pilihan, mesin: 'gpt_image' }, p.token)).rejects.toMatchObject({ status: 428 }); // other engine, same items
    const baru = await jalankan(pilihan);
    void baru;
    expect(rek.rekam).toHaveLength(1);
    expect(rek.rekam[0]!.mesin).toBe('nano_banana');
    expect(rek.rekam[0]!.tags).toEqual(['MUKA-depan', 'PRODUK-a1', 'PRODUK-b1', 'POSE1']);
    await t.diam();
  });

  it('proyek memakai Nano Banana sebagai mesin bawaan bila diatur', async () => {
    const rek = mesinMerekam();
    const { t, pid, perkiraan, jalankan } = await siapkan(rek.mesin);
    const inti = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek.inti;
    await t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: inti.revision, mesin_gambar: 'nano_banana' });
    expect((await perkiraan({ variasi_ids: ['v1'] })).mesin).toBe('nano_banana');
    await jalankan({ variasi_ids: ['v1'] });
    expect(new Set(rek.rekam.map((x) => x.mesin))).toEqual(new Set(['nano_banana']));
  });
});

describe('MT2 gambar adegan: setujui, ulang satu, ganti manual', () => {
  it('setujui satu / semua, batal setuju, dicatat; semua disetujui = langkah selesai', async () => {
    const rek = mesinMerekam();
    const { t, pid, base, jalankan, lihat } = await siapkan(rek.mesin);
    await jalankan();
    const putus = (v: string, k: string, keputusan: string) => t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/${v}/${k}/putuskan`, { keputusan });
    expect(baris((await putus('v1', 'a1', 'setuju')).proyek, 'v1', 'a1').keputusan).toBe('setuju');
    expect(baris((await putus('v1', 'a1', 'belum')).proyek, 'v1', 'a1').keputusan).toBe('belum');
    await putus('v1', 'a1', 'setuju');
    await expect(putus('v1', 'a1', 'ulang')).rejects.toMatchObject({ status: 400 });
    await expect(putus('v1', 'a8', 'setuju')).rejects.toMatchObject({ status: 404 });

    // One variation approved, the other not: the step still needs a look.
    const satu = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/setujui-semua`, { variasi_ids: ['v1'] })).proyek;
    expect(satu.adegan.filter((a) => a.variasi_id === 'v1').every((a) => a.keputusan === 'setuju')).toBe(true);
    expect(satu.adegan.filter((a) => a.variasi_id === 'v2').every((a) => a.keputusan === 'belum')).toBe(true);
    expect(satu.langkah.adegan).toBe('perlu_dicek');
    const semua = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/setujui-semua`, {})).proyek;
    expect(semua.adegan.every((a) => a.keputusan === 'setuju')).toBe(true);
    expect(semua.langkah.adegan).toBe('selesai');
    await expect(t.panggil('POST', `${base}/setujui-semua`, { variasi_ids: ['kemeja'] })).rejects.toMatchObject({ status: 400 });

    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan.map((l) => l.apa);
    expect(log).toEqual(expect.arrayContaining(['adegan.setuju', 'adegan.batal_setuju', 'adegan.setujui_semua']));
    expect((await lihat()).langkah.adegan).toBe('selesai');
  });

  it('buat ulang satu = perkiraan baru + persetujuan baru; gambar lama diganti, versi naik, setuju dihapus, dicatat', async () => {
    const rek = mesinMerekam();
    const { t, pid, perkiraan, buat, jalankan, base } = await siapkan(rek.mesin);
    await jalankan();
    await t.panggil('POST', `${base}/setujui-semua`, {});
    expect(rek.rekam).toHaveLength(6);

    // The plain estimate has nothing left; redoing one item always asks again.
    await expect(perkiraan()).rejects.toMatchObject({ status: 422 });
    const item = { item: [{ variasi_id: 'v2', kunci: 'a2' }] };
    const p = await perkiraan(item);
    expect(p).toMatchObject({ jumlah: 1, biaya: 700, rincian: '1 variasi × 1 adegan = 1 gambar' });
    await expect(buat({}, p.token)).rejects.toMatchObject({ status: 422 }); // nothing to make without the item (and the token is not for it)
    await buat(item, p.token);
    await t.diam();
    await expect(buat(item, p.token)).rejects.toMatchObject({ status: 428, message: expect.stringContaining('sudah dipakai') });
    expect(rek.rekam).toHaveLength(7);
    const v = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(baris(v, 'v2', 'a2')).toMatchObject({ keputusan: 'belum', gambar: { status: 'siap', versi: 2 } });
    expect(baris(v, 'v2', 'a1')).toMatchObject({ keputusan: 'setuju', gambar: { versi: 1 } }); // the others are untouched
    expect(v.langkah.adegan).toBe('perlu_dicek');
    const g = await t.panggil<{ bytes: Buffer }>('GET', `${base}/v2/a2/gambar`);
    expect(g.bytes.toString('latin1')).toContain('HASIL7');
    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan;
    expect(log.find((l) => l.apa === 'adegan.ulang')).toMatchObject({ sasaran: 'v2/a2', dari: { versi: 1, mesin: 'gpt_image', keputusan: 'setuju' } });

    await expect(perkiraan({ item: [{ variasi_id: 'v7', kunci: 'a1' }] })).rejects.toMatchObject({ status: 404 });
    await expect(perkiraan({ item: [{ variasi_id: 'v1', kunci: 'a9' }] })).rejects.toMatchObject({ status: 404 });
    await expect(perkiraan({ item: [{ variasi_id: 'v1', kunci: 'a1' }], variasi_ids: ['v1'] })).rejects.toMatchObject({ status: 400 });
    await expect(perkiraan({ item: [{ variasi_id: 'v1', kunci: '../x' }] })).rejects.toMatchObject({ status: 400 });
    await expect(perkiraan({ mesin: 'dalle' })).rejects.toMatchObject({ status: 400 });
    await expect(perkiraan({ lain: 1 })).rejects.toMatchObject({ status: 400 });
  });

  it('ganti manual dengan unggahan: sumber manual, otomatis disetujui, dicatat; bukan gambar ditolak', async () => {
    const rek = mesinMerekam();
    const { t, pid, base, jalankan } = await siapkan(rek.mesin);
    await jalankan({ item: [{ variasi_id: 'v1', kunci: 'a1' }] });
    const unggah = tanda('GAMBAR-SAYA');
    const v = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/v1/a1/gambar`, unggah, 'foto-saya.png')).proyek;
    expect(baris(v, 'v1', 'a1')).toMatchObject({ keputusan: 'setuju', gambar: { status: 'siap', sumber: 'manual', mesin: null, model: null, versi: 2 } });
    const g = await t.panggil<{ bytes: Buffer }>('GET', `${base}/v1/a1/gambar`);
    expect(g.bytes.equals(unggah)).toBe(true);
    // An item never made can also be filled by hand.
    const baru = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/v2/a3/gambar`, tanda('LAIN'), 'x.png')).proyek;
    expect(baris(baru, 'v2', 'a3')).toMatchObject({ gambar: { sumber: 'manual', versi: 1 } });
    expect(rek.rekam).toHaveLength(1);
    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan.filter((l) => l.apa === 'adegan.ganti');
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ sasaran: 'v1/a1', dari: { sumber: 'mesin', versi: 1 }, jadi: { sumber: 'manual' } });
    await expect(t.panggil('POST', `${base}/v1/a1/gambar`, Buffer.from('bukan gambar'))).rejects.toMatchObject({ status: 415 });
    await expect(t.panggil('POST', `${base}/v1/a9/gambar`, unggah)).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('POST', `${base}/v9/a1/gambar`, unggah)).rejects.toMatchObject({ status: 404 });
  });
});

describe('MT2 gambar adegan: gagal, batal, mulai ulang, syarat', () => {
  it('mesin gagal: alasan jelas di barisnya, tidak ditagih, langkah gagal; bisa dibuat ulang', async () => {
    const rek = mesinMerekam({ gagalKe: [1] });
    const { t, pid, perkiraan, buat, lihat } = await siapkan(rek.mesin);
    const pilihan = { item: [{ variasi_id: 'v1', kunci: 'a1' }] };
    const p = await perkiraan(pilihan);
    const r = await buat(pilihan, p.token);
    await t.diam();
    const v = await lihat();
    expect(baris(v, 'v1', 'a1').gambar).toMatchObject({ status: 'gagal', alasan: 'Kunci ditolak penyedia', versi: 0 });
    expect(v.langkah.adegan).toBe('gagal');
    expect(v.tugas.find((x) => x.tugas_id === r.tugas[0]!.tugas_id)).toMatchObject({ state: 'gagal', alasan: 'Kunci ditolak penyedia' });
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { ok: boolean; biaya: number });
    expect(buku).toEqual([expect.objectContaining({ ok: false, biaya: 0 })]);
    // A failed item is made again without anything else.
    const p2 = await perkiraan();
    expect(p2.jumlah).toBe(6);
    const ulang = await perkiraan(pilihan);
    await buat(pilihan, ulang.token);
    await t.diam();
    const v2 = await lihat();
    expect(baris(v2, 'v1', 'a1').gambar).toMatchObject({ status: 'siap', versi: 1, alasan: null });
    expect(pid).toBeTruthy();
  });

  it('Batalkan: yang berjalan berhenti, yang antre tidak pernah jalan, baris kembali kosong; tidak bisa membayar dua kali', async () => {
    const rek = mesinMerekam({ tunggu: true });
    const { t, base, perkiraan, buat, lihat } = await siapkan(rek.mesin);
    const p = await perkiraan();
    await buat({}, p.token);
    for (let i = 0; i < 200 && rek.dimulai() < 2; i++) await new Promise((r) => setTimeout(r, 10));
    expect(rek.dimulai()).toBe(2); // at most 2 pictures at once
    await new Promise((r) => setTimeout(r, 30));
    expect(rek.dimulai()).toBe(2);
    // While they run (or wait), the same items cannot be ordered again.
    await expect(perkiraan()).rejects.toMatchObject({ status: 422 });
    await expect(perkiraan({ item: [{ variasi_id: 'v1', kunci: 'a1' }] })).rejects.toMatchObject({ status: 409, message: 'Gambar adegan 1 untuk V1 sedang dibuat. Tunggu selesai atau batalkan dulu.' });
    expect((await lihat()).langkah.adegan).toBe('berjalan');

    const b = await t.panggil<{ proyek: Mt2ProyekView; dibatalkan: number }>('POST', `${base}/batal`, {});
    expect(b.dibatalkan).toBe(6);
    await t.diam();
    const v = await lihat();
    expect(v.adegan.every((a) => a.gambar.status === 'kosong' && a.gambar.versi === 0)).toBe(true);
    expect(v.tugas.filter((x) => x.jenis === 'adegan').every((x) => x.state === 'batal')).toBe(true);
    expect(rek.dimulai()).toBe(2); // the four that were waiting never started
    // Nothing was charged for a cancelled picture.
    await expect(fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).rejects.toBeDefined();
    expect(v.langkah.adegan).toBe('perlu_dicek');
  });

  it('barisan yang tertinggal "membuat" setelah server mulai ulang jadi gagal dengan alasan', async () => {
    const { t, pid, lihat } = await siapkan();
    const baru = (kunci: string, status: Mt2GambarAdegan['gambar']['status']): Mt2GambarAdegan => ({ variasi_id: 'v1', adegan_id: kunci.slice(1), kunci, gambar: { ...MT2_GAMBAR_KOSONG, status }, keputusan: 'belum', prompt: '' });
    await tulisJson(fileProyek(t.ws, pid, 'adegan'), [baru('a1', 'membuat'), baru('a2', 'antre'), { ...baru('a3', 'siap'), gambar: { ...SIAP } }]);
    const v = await lihat();
    expect(baris(v, 'v1', 'a1').gambar).toMatchObject({ status: 'gagal' });
    expect(baris(v, 'v1', 'a1').gambar.alasan).toMatch(/mulai ulang/);
    expect(baris(v, 'v1', 'a2').gambar.status).toBe('gagal');
    expect(baris(v, 'v1', 'a3').gambar.status).toBe('siap');
  });

  it('syarat bahan diperiksa sebelum minta persetujuan biaya', async () => {
    const { t, pid, perkiraan, base } = await siapkan();
    // location without a picture
    const pustaka = JSON.parse(await fsp.readFile(fileLokasi(t.ws, 'b1'), 'utf8'));
    pustaka.lokasi[0].gambar = { ...MT2_GAMBAR_KOSONG };
    await tulisJson(fileLokasi(t.ws, 'b1'), pustaka);
    await expect(perkiraan()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('Kafe') });
    pustaka.lokasi[0].gambar = { ...SIAP };
    await tulisJson(fileLokasi(t.ws, 'b1'), pustaka);
    // a product picture gone from disk
    await fsp.rm(gambarProdukPath(t.ws, pid, 'b1'));
    await expect(perkiraan()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('hilang') });
    await simpanBerkas(gambarProdukPath(t.ws, pid, 'b1'), tanda('PRODUK-b1'));
    // the talent did not agree
    const k = JSON.parse(await fsp.readFile(fileKarakter(t.ws, 'b1', 'sinta'), 'utf8'));
    k.persetujuan_talent = false;
    await tulisJson(fileKarakter(t.ws, 'b1', 'sinta'), k);
    await expect(perkiraan()).rejects.toMatchObject({ status: 403 });
    k.persetujuan_talent = true;
    await tulisJson(fileKarakter(t.ws, 'b1', 'sinta'), k);
    expect((await perkiraan()).jumlah).toBe(6);
    // transfer job not ready / not linked
    const inti = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek.inti;
    const st = path.join(engineJobDir(t.ws, pid, JOB), 'status.json');
    const status = JSON.parse(await fsp.readFile(st, 'utf8'));
    await tulisJson(st, { ...status, state: 'berjalan' });
    await expect(perkiraan()).rejects.toMatchObject({ status: 422 });
    await tulisJson(st, status);
    await t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: inti.revision, transfer_job_id: null });
    await expect(perkiraan()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('video contoh') });
    expect(base).toBeTruthy();
  });
});

describe('MT2 gambar adegan: bagian murni', () => {
  const c = (grup: 'muka' | 'badan' | 'produk' | 'lokasi' | 'pose', label: string) => ({ grup, label, file: null });
  const semua = [c('muka', 'm1'), c('muka', 'm2'), c('muka', 'm3'), c('badan', 'b'), c('produk', 'p1'), c('produk', 'p2'), c('lokasi', 'l'), c('pose', 'pose')];

  it('pilihAcuan: urutan tetap muka → badan → produk → lokasi → pose; sempit = yang terpenting dulu', () => {
    expect(pilihAcuan(semua, 8).map((x) => x.label)).toEqual(['m1', 'm2', 'm3', 'b', 'p1', 'p2', 'l', 'pose']);
    expect(pilihAcuan(semua, 4).map((x) => x.label)).toEqual(['m1', 'p1', 'p2', 'pose']);
    expect(pilihAcuan(semua, 6).map((x) => x.label)).toEqual(['m1', 'b', 'p1', 'p2', 'l', 'pose']);
    expect(pilihAcuan(semua, 1).map((x) => x.label)).toEqual(['m1']);
    expect(pilihAcuan([c('muka', 'm1'), c('pose', 'pose')], 4).map((x) => x.label)).toEqual(['m1', 'pose']);
  });

  it('susunPrompt: adegan + semua kunci, daftar acuan bernomor', () => {
    const teks = susunPrompt({
      scene: { prompt_gambar: 'Model memutar badan' },
      karakter: { nama: 'Dewi', atribut: { bentuk: 'langsing', tinggi_cm: 170, rambut: 'pendek', catatan: '' } },
      produk: [{ nama: 'Kaos Hitam', jenis: 'atasan' }],
      lokasi: { nama: 'Pantai' },
      acuan: [{ label: 'muka depan' }, { label: 'gambar pose adegan' }],
    });
    expect(teks).toContain('ADEGAN: Model memutar badan');
    expect(teks).toContain('1. muka depan');
    expect(teks).toContain('2. gambar pose adegan');
    expect(teks).toContain('Dewi');
    expect(teks).toContain('170 cm');
    expect(teks).toContain('rambut pendek');
    expect(teks).toContain('Kaos Hitam');
    expect(teks).toContain('Pantai');
    expect(susunPrompt({ scene: { prompt_gambar: '  ' }, karakter: { nama: 'D', atribut: { bentuk: 'sedang', tinggi_cm: 160, rambut: 'hijab', catatan: '' } }, produk: [], lokasi: { nama: 'X' }, acuan: [] })).toContain('ikuti gambar pose adegan');
  });
});

describe('MT2 gambar adegan: putaran 1 (dua kali bayar, ulang yang batal / gagal)', () => {
  /** First 6 calls succeed; later ones wait for cancel (`tunggu`) or fail (`gagal`). */
  function mesinBertahap(lanjut: 'tunggu' | 'gagal') {
    let n = 0;
    const mesin = mesinPalsu({
      buatGambar: async (i) => {
        n++;
        if (n > 6) {
          if (lanjut === 'gagal') throw new Mt2MesinError('Penyedia sedang sibuk', 'lain');
          await new Promise<void>((_, tolak) => {
            if (i.signal?.aborted) tolak(new Mt2MesinError('Dibatalkan', 'batal'));
            i.signal?.addEventListener('abort', () => tolak(new Mt2MesinError('Dibatalkan', 'batal')));
          });
        }
        return { bytes: tanda(`HASIL${n}`), mime: 'image/png', model: 'gpt-image-1' };
      },
    });
    return { mesin: mesin as Mt2MesinAi, panggilan: () => n };
  }

  it('buat ulang yang dibatalkan: gambar lama dan persetujuannya tetap', async () => {
    const m = mesinBertahap('tunggu');
    const { t, base, perkiraan, buat, lihat, jalankan } = await siapkan(m.mesin);
    await jalankan();
    await t.panggil('POST', `${base}/setujui-semua`, {});
    expect(baris(await lihat(), 'v1', 'a1').keputusan).toBe('setuju');
    const pilihan = { item: [{ variasi_id: 'v1', kunci: 'a1' }] };
    await buat(pilihan, (await perkiraan(pilihan)).token);
    for (let i = 0; i < 200 && m.panggilan() < 7; i++) await new Promise((r) => setTimeout(r, 10));
    await t.panggil('POST', `${base}/batal`, {});
    await t.diam();
    const r = baris(await lihat(), 'v1', 'a1');
    expect(r.gambar).toMatchObject({ status: 'siap', versi: 1, alasan: null });
    expect(r.keputusan).toBe('setuju');
  });

  it('buat ulang yang gagal: gambar lama tetap siap dan masih bisa disetujui; ada alasannya', async () => {
    const m = mesinBertahap('gagal');
    const { t, base, perkiraan, buat, lihat, jalankan } = await siapkan(m.mesin);
    await jalankan();
    const pilihan = { item: [{ variasi_id: 'v2', kunci: 'a2' }] };
    await buat(pilihan, (await perkiraan(pilihan)).token);
    await t.diam();
    const r = baris(await lihat(), 'v2', 'a2');
    expect(r.gambar).toMatchObject({ status: 'siap', versi: 1 });
    expect(r.gambar.alasan).toMatch(/Buat ulang gagal.*Penyedia sedang sibuk/);
    await t.panggil('POST', `${base}/v2/a2/putuskan`, { keputusan: 'setuju' });
    expect(baris(await lihat(), 'v2', 'a2').keputusan).toBe('setuju');
  });

  it('dua persetujuan sah untuk gambar yang sama dikirim bersamaan: hanya satu yang jalan', async () => {
    const m = mesinBertahap('tunggu');
    const { t, perkiraan, buat, lihat, jalankan } = await siapkan(m.mesin);
    await jalankan();
    const pilihan = { item: [{ variasi_id: 'v1', kunci: 'a3' }] };
    const a = await perkiraan(pilihan);
    const b = await perkiraan(pilihan);
    expect(a.token).not.toBe(b.token);
    const hasil = await Promise.allSettled([buat(pilihan, a.token), buat(pilihan, b.token)]);
    expect(hasil.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
    expect(hasil.filter((h) => h.status === 'rejected')).toHaveLength(1);
    for (let i = 0; i < 200 && m.panggilan() < 7; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    expect(m.panggilan()).toBe(7);
    await t.panggil('POST', `/api/mt2/proyek/${(await lihat()).inti.project_id}/adegan/batal`, {});
    await t.diam();
  });
});

describe('MT2 gambar adegan: putaran 2 (Batalkan terlambat tidak menimpa gambar lama)', () => {
  it('gambar ulang yang tiba setelah Batalkan tidak dipasang: gambar lama, versi, dan persetujuan tetap; tugas Dibatalkan; biaya tetap dicatat', async () => {
    let n = 0;
    let lepas: (() => void) | null = null;
    const mesin = mesinPalsu({
      // Ignores the cancel signal on purpose: the answer arrives although Batalkan was pressed.
      buatGambar: async () => {
        n++;
        if (n > 6) await new Promise<void>((res) => (lepas = res));
        return { bytes: tanda(`HASIL${n}`), mime: 'image/png', model: 'gpt-image-1' };
      },
    }) as Mt2MesinAi;
    const { t, base, perkiraan, buat, lihat, jalankan } = await siapkan(mesin);
    await jalankan();
    await t.panggil('POST', `${base}/setujui-semua`, {});
    const sebelum = baris(await lihat(), 'v1', 'a1');
    expect(sebelum.keputusan).toBe('setuju');
    const pilihan = { item: [{ variasi_id: 'v1', kunci: 'a1' }] };
    await buat(pilihan, (await perkiraan(pilihan)).token);
    for (let i = 0; i < 200 && n < 7; i++) await new Promise((r) => setTimeout(r, 10));
    await t.panggil('POST', `${base}/batal`, {});
    lepas!();
    await t.diam();
    const r = baris(await lihat(), 'v1', 'a1');
    expect(r.gambar).toMatchObject({ status: 'siap', versi: sebelum.gambar.versi, alasan: null });
    expect(r.keputusan).toBe('setuju');
    const tugas = (await lihat()).tugas.filter((x) => x.sasaran === 'v1/a1');
    expect(tugas.at(-1)).toMatchObject({ state: 'batal', alasan: 'Dibatalkan' });
    // the call was made and paid for: the ledger says so
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { ok: boolean });
    expect(buku).toHaveLength(7);
    expect(buku.every((b) => b.ok)).toBe(true);
  });
});

describe('MT2 tanpa muka (kepala terpotong di atas bingkai)', () => {
  it('wajah tidak dikirim ke AI, perintahnya memotong di leher, pilihan tercatat; pakai muka tetap seperti dulu', async () => {
    const rek = mesinMerekam();
    const { t, pid, lihat, jalankan } = await siapkan(rek.mesin);
    const rev = (await lihat()).inti.revision;
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: rev, wajah: 'setengah' })).rejects.toMatchObject({ status: 400 });
    const p = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: rev, wajah: 'tanpa' })).proyek;
    expect(p.inti.wajah).toBe('tanpa');
    await jalankan({ variasi_ids: ['v1'] });
    expect(rek.rekam).toHaveLength(3);
    for (const r of rek.rekam) {
      expect(r.tags.some((x) => x.startsWith('MUKA'))).toBe(false);
      expect(r.tags[0]).toBe('BADAN-penuh');
      expect(r.prompt).toContain('potong di leher');
      expect(r.prompt).toContain('Kepala tetap di luar bingkai');
      expect(r.prompt).not.toContain('Wajah tidak berubah bentuk');
    }
    // the choice is in the decision log
    const log = await fsp.readFile(path.join(path.dirname(fileProyek(t.ws, pid, 'produk')), 'keputusan.jsonl'), 'utf8');
    expect(log).toContain('proyek.wajah');
    // back to "pakai muka": face pictures are sent again
    await t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: (await lihat()).inti.revision, wajah: 'pakai' });
    await jalankan({ variasi_ids: ['v2'] });
    const lagi = rek.rekam.slice(3);
    expect(lagi.every((r) => r.tags[0] === 'MUKA-depan' && !r.prompt.includes('potong di leher'))).toBe(true);
  });

  it('susunPrompt tanpa wajah: kunci badan dan warna kulit, bukan wajah', () => {
    const teks = susunPrompt({ scene: { prompt_gambar: 'Adegan' }, karakter: { nama: 'D', atribut: { bentuk: 'sedang', tinggi_cm: 160, rambut: 'hijab', catatan: '' } }, produk: [], lokasi: { nama: 'X' }, acuan: [], tanpaWajah: true });
    expect(teks).toContain('BINGKAI');
    expect(teks).toContain('warna kulit sama persis');
    expect(teks).not.toContain('wajah dan badan sama persis');
  });
});

describe('MT2 gambar adegan: perintah sendiri, perintah tambahan, perbaiki', () => {
  it('perintah tambahan proyek masuk ke semua perintah gambar, tercatat, bisa dihapus; terlalu panjang ditolak', async () => {
    const rek = mesinMerekam();
    const { t, pid, lihat, jalankan } = await siapkan(rek.mesin);
    const rev = (await lihat()).inti.revision;
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: rev, perintah_tambahan: 'x'.repeat(1001) })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: rev, perintah_tambahan: 5 })).rejects.toMatchObject({ status: 400 });
    const p = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: rev, perintah_tambahan: '  badan menghadap kamera\u0007  ' })).proyek;
    expect(p.inti.perintah_tambahan).toBe('badan menghadap kamera');
    await jalankan({ variasi_ids: ['v1'] });
    expect(rek.rekam).toHaveLength(3);
    for (const r of rek.rekam) {
      expect(r.prompt).toContain('PERINTAH TAMBAHAN DARI TIM (wajib diikuti):\nbadan menghadap kamera');
      expect(r.prompt).toContain('KUNCI (wajib sama persis'); // the locks stay
    }
    const log = await fsp.readFile(path.join(path.dirname(fileProyek(t.ws, pid, 'produk')), 'keputusan.jsonl'), 'utf8');
    expect(log).toContain('proyek.perintah_tambahan');
    const kosong = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: (await lihat()).inti.revision, perintah_tambahan: '   ' })).proyek;
    expect(kosong.inti.perintah_tambahan).toBeNull();
    await jalankan({ variasi_ids: ['v2'] });
    expect(rek.rekam.slice(3).every((r) => !r.prompt.includes('PERINTAH TAMBAHAN'))).toBe(true);
  });

  it('perintah sendiri untuk satu gambar: dipakai apa adanya, disimpan untuk ulang berikutnya, bisa dikembalikan ke otomatis', async () => {
    const rek = mesinMerekam();
    const { jalankan, lihat } = await siapkan(rek.mesin);
    await jalankan({ variasi_ids: ['v1'] });
    const it1 = { variasi_id: 'v1', kunci: 'a2' };
    await jalankan({ item: [{ ...it1, perintah: 'Foto model berdiri, tangan di pinggang.' }] });
    expect(rek.rekam[3]!.prompt).toBe('Foto model berdiri, tangan di pinggang.');
    expect(baris(await lihat(), 'v1', 'a2')).toMatchObject({ perintah_sendiri: 'Foto model berdiri, tangan di pinggang.', prompt: 'Foto model berdiri, tangan di pinggang.' });
    // a plain redo keeps using it
    await jalankan({ item: [it1] });
    expect(rek.rekam[4]!.prompt).toBe('Foto model berdiri, tangan di pinggang.');
    // null = back to the automatic prompt
    await jalankan({ item: [{ ...it1, perintah: null }] });
    expect(rek.rekam[5]!.prompt).toContain('KUNCI (wajib sama persis');
    expect(baris(await lihat(), 'v1', 'a2').perintah_sendiri).toBeNull();
  });

  it('perbaiki: gambar sekarang ikut sebagai acuan pertama, perintahnya hanya mengubah yang ditulis; belum ada gambar = 422', async () => {
    const rek = mesinMerekam();
    const { perkiraan, buat, jalankan } = await siapkan(rek.mesin);
    // not made yet → cannot fix
    const belum = { item: [{ variasi_id: 'v1', kunci: 'a1', perbaiki: 'tangan kiri di pinggang' }] };
    await expect(buat(belum, (await perkiraan(belum)).token)).rejects.toMatchObject({ status: 422 });
    await jalankan({ variasi_ids: ['v1'] });
    await jalankan({ item: [{ variasi_id: 'v1', kunci: 'a1', perbaiki: 'tangan kiri di pinggang' }] });
    const r = rek.rekam.at(-1)!;
    expect(r.tags[0]).toMatch(/^HASIL\d+$/); // the current picture is the base
    expect(r.tags).toContain('MUKA-depan');
    expect(r.prompt).toContain('PERBAIKAN (paling penting)');
    expect(r.prompt).toContain('hanya ubah ini:\ntangan kiri di pinggang');
    expect(r.prompt).toContain('1. gambar hasil sebelumnya (perbaiki gambar ini)');
    // fixing / own prompt is for one picture at a time; too long is refused
    await expect(perkiraan({ item: [{ variasi_id: 'v1', kunci: 'a1', perbaiki: 'x' }, { variasi_id: 'v1', kunci: 'a2' }] })).rejects.toMatchObject({ status: 400 });
    await expect(perkiraan({ item: [{ variasi_id: 'v1', kunci: 'a1', perintah: 'x'.repeat(4001) }] })).rejects.toMatchObject({ status: 400 });
  });

  it('rapikanPerintah: buang huruf kendali, rapikan spasi dan baris kosong', () => {
    expect(rapikanPerintah('  a\u0000b   c\r\n\n\n\nd  ', 100, 'x')).toBe('a b c\n\nd');
    expect(() => rapikanPerintah('abc', 2, 'Perintah')).toThrow(/maksimal 2/);
    expect(() => rapikanPerintah(3, 9, 'Perintah')).toThrow(/teks/);
  });
});
