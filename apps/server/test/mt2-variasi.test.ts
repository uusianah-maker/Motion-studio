import { describe, expect, it } from 'vitest';
import { MT2_GAMBAR_KOSONG, MT2_MAKS_VARIASI, type Mt2CatatanKeputusan, type Mt2GambarAdegan, type Mt2Karakter, type Mt2Produk, type Mt2ProyekView, type Mt2Variasi, type Mt2VariasiInput } from '../src/mt2/kontrak.js';
import { PUSTAKA_KOSONG, fileKarakter, fileLokasi, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { susunPakaian, urutkanKombinasi } from '../src/mt2/variasi.js';
import { siapkanMt2 } from './mt2/bantu.js';

type Uji = Awaited<ReturnType<typeof siapkanMt2>>;
const SIAP = { ...MT2_GAMBAR_KOSONG, status: 'siap' as const, sumber: 'manual' as const, versi: 1 };
const produk = (id: string, jenis: Mt2Produk['jenis']): Mt2Produk => ({ produk_id: id, nama: id, jenis, jenis_sumber: 'manual', yakin: 1, asal: 'upload', katalog: null, warna_utama: null, gambar: SIAP, created_at: 1 });

/** A project with a character, 3 locations, 3 tops, 2 bottoms and 1 dress (all ready), as the team would leave steps 1–4. */
async function siapkan(opts: { atasan?: number; bawahan?: number; terusan?: number; lokasi?: number } = {}): Promise<{ t: Uji; pid: string; atur: (b: Record<string, unknown>) => Promise<Mt2ProyekView> }> {
  const t = await siapkanMt2();
  const pid = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', '/api/mt2/proyek', { nama: 'Uji variasi', brand_id: 'b1' })).proyek.inti.project_id;
  await tulisJson(fileKarakter(t.ws, 'b1', 'sinta'), { schema: 'mt2-karakter/1', karakter_id: 'sinta', brand_id: 'b1', nama: 'Sinta', persetujuan_talent: true, status: 'terkunci', revision: 1 } as unknown as Mt2Karakter);
  const nL = opts.lokasi ?? 3;
  await tulisJson(fileLokasi(t.ws, 'b1'), {
    ...PUSTAKA_KOSONG('b1'),
    lokasi: Array.from({ length: nL }, (_, i) => ({ lokasi_id: `l${i + 1}`, nama: `Lokasi ${i + 1}`, jenis: 'dalam', asal: 'preset', preset_id: null, prompt: '', gambar: SIAP, favorit: false, created_at: 1 })),
  });
  const daftar: Mt2Produk[] = [
    ...Array.from({ length: opts.atasan ?? 3 }, (_, i) => produk(`a${i + 1}`, 'atasan')),
    ...Array.from({ length: opts.bawahan ?? 2 }, (_, i) => produk(`b${i + 1}`, 'bawahan')),
    ...Array.from({ length: opts.terusan ?? 1 }, (_, i) => produk(`t${i + 1}`, 'terusan')),
  ];
  await tulisJson(fileProyek(t.ws, pid, 'produk'), daftar);
  const atur = async (b: Record<string, unknown>) => (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/atur`, b)).proyek;
  await atur({ expected_revision: 0, karakter_id: 'sinta', lokasi_ids: Array.from({ length: nL }, (_, i) => `l${i + 1}`) });
  return { t, pid, atur };
}
const susun = async (t: Uji, pid: string, b: Record<string, unknown> = {}) => (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/variasi/susun`, b)).proyek;
const simpanList = async (t: Uji, pid: string, variasi: unknown[]) => (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/variasi`, { variasi })).proyek;
const isi = (v: Mt2Variasi) => [v.atasan_id, v.bawahan_id, v.lain_id, v.lokasi_id].join('|');
const baris = (v: Mt2Variasi): Mt2VariasiInput => ({ variasi_id: v.variasi_id, karakter_id: v.karakter_id, atasan_id: v.atasan_id, bawahan_id: v.bawahan_id, lain_id: v.lain_id, lokasi_id: v.lokasi_id, aktif: v.aktif });

describe('MT2 variasi: campuran murni', () => {
  const daftar = [...['a1', 'a2', 'a3'].map((id) => produk(id, 'atasan')), ...['b1', 'b2'].map((id) => produk(id, 'bawahan')), produk('t1', 'terusan'), produk('x1', 'lain')];

  it('pakaian: atasan × bawahan, terusan dan lain sendiri-sendiri; hanya satu jenis = sendiri', () => {
    const p = susunPakaian(daftar);
    expect(p).toHaveLength(3 * 2 + 2);
    expect(p).toContainEqual({ atasan_id: 'a2', bawahan_id: 'b1', lain_id: null });
    expect(p).toContainEqual({ atasan_id: null, bawahan_id: null, lain_id: 't1' });
    expect(p).toContainEqual({ atasan_id: null, bawahan_id: null, lain_id: 'x1' });
    expect(susunPakaian([produk('a1', 'atasan'), produk('a2', 'atasan')])).toEqual([
      { atasan_id: 'a1', bawahan_id: null, lain_id: null },
      { atasan_id: 'a2', bawahan_id: null, lain_id: null },
    ]);
    expect(susunPakaian([])).toEqual([]);
  });

  it('urutan: dua belas pertama menyebar ke semua pakaian dan semua lokasi; semua pasangan ada tepat sekali', () => {
    const p = susunPakaian(daftar);
    const semua = urutkanKombinasi(p, ['l1', 'l2', 'l3']);
    expect(semua).toHaveLength(p.length * 3);
    expect(new Set(semua.map((k) => `${k.atasan_id}|${k.bawahan_id}|${k.lain_id}|${k.lokasi_id}`)).size).toBe(semua.length);
    const awal = semua.slice(0, 8);
    expect(new Set(awal.map((k) => `${k.atasan_id}|${k.bawahan_id}|${k.lain_id}`)).size).toBe(8); // 8 different outfits first
    expect(new Set(awal.map((k) => k.lokasi_id)).size).toBe(3);
    expect(urutkanKombinasi(p, ['l1', 'l2', 'l3'])).toEqual(semua); // no seed = always the same
  });

  it('acak: bijih yang sama = urutan sama, bijih lain = campuran lain', () => {
    const p = susunPakaian(daftar);
    const L = ['l1', 'l2', 'l3'];
    const kunci = (x: ReturnType<typeof urutkanKombinasi>) => x.slice(0, 12).map((k) => `${k.atasan_id}${k.bawahan_id}${k.lain_id}${k.lokasi_id}`).join(',');
    expect(kunci(urutkanKombinasi(p, L, 7))).toBe(kunci(urutkanKombinasi(p, L, 7)));
    const beda = new Set([undefined, 1, 2, 3, 4, 5].map((s) => kunci(urutkanKombinasi(p, L, s))));
    expect(beda.size).toBeGreaterThan(3);
    for (const s of [1, 2, 3]) expect(urutkanKombinasi(p, L, s)).toHaveLength(p.length * 3);
  });
});

describe('MT2 variasi: rute susun', () => {
  it('menyusun paling banyak 12 baris aktif, id v1..v12, asal mesin, tercatat; langkah produk selesai', async () => {
    const { t, pid } = await siapkan();
    const v = await susun(t, pid);
    expect(v.variasi).toHaveLength(MT2_MAKS_VARIASI);
    expect(v.variasi.map((x) => x.variasi_id)).toEqual(Array.from({ length: 12 }, (_, i) => `v${i + 1}`));
    expect(v.variasi.every((x) => x.aktif && x.asal === 'mesin' && x.karakter_id === 'sinta')).toBe(true);
    expect(new Set(v.variasi.map(isi)).size).toBe(12);
    expect(v.langkah.produk).toBe('selesai');
    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan;
    expect(log.at(-1)).toMatchObject({ apa: 'variasi.susun', jadi: { baris: 12, jumlah: 12, acak: null } });

    // Mixing again with the same settings keeps the same rows and ids.
    const lagi = await susun(t, pid);
    expect(lagi.variasi.map((x) => `${x.variasi_id}:${isi(x)}`)).toEqual(v.variasi.map((x) => `${x.variasi_id}:${isi(x)}`));
  });

  it('jumlah dibatasi; tanpa karakter / lokasi / produk = 422 dengan pesan jelas', async () => {
    const { t, pid, atur } = await siapkan();
    expect((await susun(t, pid, { jumlah: 4 })).variasi).toHaveLength(4);
    await expect(susun(t, pid, { jumlah: 13 })).rejects.toMatchObject({ status: 400 });
    await expect(susun(t, pid, { jumlah: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(susun(t, pid, { acak: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(susun(t, pid, { banyak: 3 })).rejects.toMatchObject({ status: 400 });
    await atur({ expected_revision: 1, lokasi_ids: [] });
    await expect(susun(t, pid)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('lokasi') });
    await atur({ expected_revision: 2, karakter_id: null });
    await expect(susun(t, pid)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('karakter') });
    const kosong = await siapkan({ atasan: 0, bawahan: 0, terusan: 0 });
    await expect(susun(kosong.t, kosong.pid)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('produk') });
  });

  it('acak memberi campuran lain; baris manual tetap, dan tidak tertimpa', async () => {
    const { t, pid } = await siapkan();
    const a = await susun(t, pid, { jumlah: 5 });
    // The team edits v2 by hand (another outfit): it becomes manual and must survive every mix.
    const sunting = a.variasi.map(baris);
    const dipilih = sunting.find((b) => b.variasi_id === 'v2')!;
    dipilih.atasan_id = 'a3';
    dipilih.bawahan_id = 'b2';
    dipilih.lokasi_id = 'l3';
    const b = await simpanList(t, pid, sunting);
    expect(b.variasi.find((x) => x.variasi_id === 'v2')).toMatchObject({ asal: 'manual', atasan_id: 'a3', bawahan_id: 'b2', lokasi_id: 'l3' });
    expect(b.variasi.filter((x) => x.asal === 'mesin')).toHaveLength(4);

    const urutan = new Set<string>();
    for (const seed of [11, 12, 13, 14]) {
      const c = await susun(t, pid, { jumlah: 5, acak: seed });
      const manual = c.variasi.find((x) => x.variasi_id === 'v2')!;
      expect(manual).toMatchObject({ asal: 'manual', atasan_id: 'a3', bawahan_id: 'b2', lokasi_id: 'l3', aktif: true });
      expect(c.variasi.filter((x) => x.aktif)).toHaveLength(6); // 1 manual + the 5 asked
      expect(c.variasi.filter((x) => x.aktif && x.asal === 'mesin')).toHaveLength(5);
      expect(new Set(c.variasi.filter((x) => x.aktif).map(isi)).size).toBe(c.variasi.filter((x) => x.aktif).length); // no duplicate of the manual row
      urutan.add(c.variasi.filter((x) => x.asal === 'mesin' && x.aktif).map(isi).sort().join(';'));
    }
    expect(urutan.size).toBeGreaterThan(1); // a different mix for a different seed
    // New engine rows get fresh ids, never one that was used before.
    const ids = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek.variasi.map((x) => Number(x.variasi_id.slice(1)));
    expect(Math.max(...ids)).toBeGreaterThan(5);
  });

  it('semua slot terpakai baris manual: campuran mesin mengisi sisanya saja (total aktif <= 12)', async () => {
    const { t, pid } = await siapkan();
    const a = await susun(t, pid, { jumlah: 12 });
    // Keep 10 as manual by saving them as edited (change the location of each, keeping them distinct).
    const sunting: Mt2VariasiInput[] = [];
    for (const at of ['a1', 'a2', 'a3']) for (const bw of ['b1', 'b2']) for (const l of ['l1', 'l2', 'l3']) sunting.push({ karakter_id: 'sinta', atasan_id: at, bawahan_id: bw, lain_id: null, lokasi_id: l, aktif: true });
    sunting.length = 10;
    void a;
    const b = await simpanList(t, pid, sunting);
    expect(b.variasi).toHaveLength(10);
    const c = await susun(t, pid, { acak: 3 });
    expect(c.variasi.filter((x) => x.aktif)).toHaveLength(12);
    expect(c.variasi.filter((x) => x.asal === 'manual' && x.aktif)).toHaveLength(10);
    expect(c.variasi.filter((x) => x.asal === 'mesin' && x.aktif)).toHaveLength(2);
  });

  it('baris mesin yang sudah punya gambar adegan tidak hilang saat campuran lain: hanya dimatikan', async () => {
    const { t, pid } = await siapkan();
    const a = await susun(t, pid, { jumlah: 3 });
    const v1 = a.variasi[0]!;
    const adegan: Mt2GambarAdegan[] = [{ variasi_id: v1.variasi_id, adegan_id: '1', kunci: 'a1', gambar: SIAP, keputusan: 'belum', prompt: '' }];
    await tulisJson(fileProyek(t.ws, pid, 'adegan'), adegan);
    let c = a;
    for (const seed of [21, 22, 23, 24, 25, 26]) {
      c = await susun(t, pid, { jumlah: 3, acak: seed });
      if (!c.variasi.find((x) => x.variasi_id === v1.variasi_id)?.aktif) break;
    }
    const kept = c.variasi.find((x) => x.variasi_id === v1.variasi_id);
    expect(kept).toBeDefined(); // paid work is never dropped silently
    expect(c.variasi.filter((x) => x.aktif).length).toBeLessThanOrEqual(12);
  });
});

describe('MT2 variasi: simpan daftar (suntingan tim)', () => {
  it('diperiksa: produk & lokasi harus ada, jenis cocok, maks 12 aktif, tidak kembar', async () => {
    const { t, pid } = await siapkan();
    const a = await susun(t, pid, { jumlah: 3 });
    const dasar = a.variasi.map(baris);
    const lain = (i: number, ubah: Partial<Mt2VariasiInput>) => dasar.map((b, n) => (n === i ? { ...b, ...ubah } : b));

    await expect(simpanList(t, pid, lain(0, { atasan_id: 'a-gaib' }))).rejects.toMatchObject({ status: 404 });
    await expect(simpanList(t, pid, lain(0, { lokasi_id: 'l-gaib' }))).rejects.toMatchObject({ status: 404 });
    await expect(simpanList(t, pid, lain(0, { karakter_id: 'hantu' }))).rejects.toMatchObject({ status: 404 });
    await expect(simpanList(t, pid, lain(0, { atasan_id: 'b1' }))).rejects.toMatchObject({ status: 422 }); // a bottom as top
    await expect(simpanList(t, pid, lain(0, { atasan_id: null, bawahan_id: null, lain_id: null }))).rejects.toMatchObject({ status: 422 });
    await expect(simpanList(t, pid, lain(0, { lain_id: 't1' }))).rejects.toMatchObject({ status: 422 }); // dress + top
    await expect(simpanList(t, pid, lain(1, { atasan_id: dasar[0]!.atasan_id!, bawahan_id: dasar[0]!.bawahan_id!, lokasi_id: dasar[0]!.lokasi_id }))).rejects.toMatchObject({ status: 422 }); // same as row 1
    await expect(simpanList(t, pid, lain(0, { variasi_id: 'v99' }))).rejects.toMatchObject({ status: 404 });
    await expect(simpanList(t, pid, [...dasar, { ...dasar[0]!, variasi_id: dasar[0]!.variasi_id }])).rejects.toMatchObject({ status: 400 }); // duplicate id
    await expect(simpanList(t, pid, [{ ...dasar[0]!, warna: 'merah' }])).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `/api/mt2/proyek/${pid}/variasi`, {})).rejects.toMatchObject({ status: 400 });

    // 13 active rows are refused (the 12 limit), 13 rows with one unticked are fine.
    const banyak: Mt2VariasiInput[] = [];
    const L = ['l1', 'l2', 'l3'];
    for (const at of ['a1', 'a2', 'a3']) for (const bw of ['b1', 'b2']) for (const l of L.slice(0, 3)) banyak.push({ karakter_id: 'sinta', atasan_id: at, bawahan_id: bw, lokasi_id: l, aktif: true });
    expect(banyak).toHaveLength(18);
    await expect(simpanList(t, pid, banyak.slice(0, 13).map((b) => ({ ...b })))).rejects.toMatchObject({ status: 422, message: expect.stringContaining('12') });
    const dua_belas_tambah_mati = banyak.slice(0, 13).map((b, i) => ({ ...b, aktif: i < 12 }));
    const ok = await simpanList(t, pid, [...a.variasi.map((x) => ({ ...baris(x), aktif: false })), ...dua_belas_tambah_mati.slice(0, 12)]);
    expect(ok.variasi.filter((x) => x.aktif)).toHaveLength(12);
    expect(Math.max(...ok.variasi.map((x) => Number(x.variasi_id.slice(1))))).toBeGreaterThan(3); // new rows got new ids
  });

  it('suntingan jadi baris manual, dicatat; baris yang tidak lagi ada di daftar terhapus', async () => {
    const { t, pid } = await siapkan();
    const a = await susun(t, pid, { jumlah: 4 });
    const dasar = a.variasi.map(baris);
    const [v1, v2, v3] = dasar as [Mt2VariasiInput, Mt2VariasiInput, Mt2VariasiInput];
    const hasil = await simpanList(t, pid, [{ ...v1, aktif: false }, { ...v2, lokasi_id: v2.lokasi_id === 'l1' ? 'l2' : 'l1' }, v3]);
    expect(hasil.variasi.map((x) => x.variasi_id)).toEqual([v1.variasi_id, v2.variasi_id, v3.variasi_id]);
    expect(hasil.variasi[0]).toMatchObject({ aktif: false, asal: 'mesin' }); // only unticked: still the engine's row
    expect(hasil.variasi[1]).toMatchObject({ asal: 'manual', aktif: true });
    expect(hasil.variasi[2]).toMatchObject({ asal: 'mesin' });
    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan;
    const simpan = log.find((l) => l.apa === 'variasi.simpan')!;
    expect(simpan.dari).toMatchObject({ dihapus: [a.variasi[3]!.variasi_id], dimatikan: [v1.variasi_id] });
    // v4 was removed and its id is not given to the next new row.
    const baru = await simpanList(t, pid, [...hasil.variasi.map(baris), { karakter_id: 'sinta', atasan_id: 'a3', bawahan_id: 'b2', lokasi_id: 'l3', aktif: true }]);
    expect(baru.variasi.at(-1)!.variasi_id).toBe(`v${Math.max(...a.variasi.map((x) => Number(x.variasi_id.slice(1)))) + 1}`);
  });

  it('mengganti jenis produk: baris yang jadi tidak cocok dimatikan (manual) atau dibuang (mesin)', async () => {
    const { t, pid } = await siapkan({ atasan: 2, bawahan: 1, terusan: 0, lokasi: 1 });
    const a = await susun(t, pid);
    expect(a.variasi).toHaveLength(2); // a1+b1, a2+b1 at the only location
    // v1 becomes the team's own row, v2 stays the engine's.
    const b = await simpanList(t, pid, [{ ...baris(a.variasi[0]!) }, baris(a.variasi[1]!)].map((x, i) => (i === 0 ? { ...x, lokasi_id: 'l1', aktif: true } : x)));
    const jadiManual = await simpanList(t, pid, b.variasi.map((x, i) => (i === 0 ? { ...baris(x), atasan_id: 'a1' } : baris(x))));
    expect(jadiManual.variasi[0]!.asal).toBe(a.variasi[0]!.asal); // unchanged content: asal kept
    // The team says a1 is really a bottom: both rows using it stop making sense.
    const r = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/produk/a1/atur`, { jenis: 'bawahan' })).proyek;
    expect(r.variasi.find((x) => x.atasan_id === 'a1')?.aktif ?? false).toBe(false);
    for (const x of r.variasi) if (x.aktif) expect(x.atasan_id).not.toBe('a1');
    // Removing a product removes its engine rows.
    const hapus = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `/api/mt2/proyek/${pid}/produk/a2/hapus`, {})).proyek;
    expect(hapus.variasi.some((x) => x.atasan_id === 'a2' && x.aktif)).toBe(false);
  });

  it('produk yang variasinya sudah punya gambar adegan tidak bisa dibuang atau diganti jenisnya (409), hasil tidak hilang', async () => {
    const { t, pid } = await siapkan({ atasan: 2, bawahan: 1, terusan: 0, lokasi: 1 });
    const a = await susun(t, pid);
    const v1 = a.variasi[0]!;
    const atasan = v1.atasan_id!;
    await tulisJson(fileProyek(t.ws, pid, 'adegan'), [{ variasi_id: v1.variasi_id, adegan_id: '1', kunci: 'a1', gambar: SIAP, keputusan: 'setuju', prompt: '' }] satisfies Mt2GambarAdegan[]);
    const base = `/api/mt2/proyek/${pid}/produk/${atasan}`;
    await expect(t.panggil('POST', `${base}/hapus`, {})).rejects.toMatchObject({ status: 409 });
    await expect(t.panggil('POST', `${base}/atur`, { jenis: 'bawahan' })).rejects.toMatchObject({ status: 409 });
    // Nama boleh diganti, dan jenis yang tetap cocok juga tidak ditolak (tidak mengubah apa pun).
    await t.panggil('POST', `${base}/atur`, { nama: 'Nama baru' });
    const sesudah = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(sesudah.produk.some((p) => p.produk_id === atasan)).toBe(true);
    expect(sesudah.variasi.find((x) => x.variasi_id === v1.variasi_id)?.aktif).toBe(true);
    // Produk lain yang belum punya hasil tetap bisa dibuang.
    const lain = sesudah.produk.find((p) => p.jenis === 'atasan' && p.produk_id !== atasan)!;
    await t.panggil('POST', `/api/mt2/proyek/${pid}/produk/${lain.produk_id}/hapus`, {});
  });

  it('produk yang variasinya sedang dibuat gambarnya (tugas antre/jalan, sudah ditagih) tidak bisa dibuang atau diganti jenisnya (409), lalu boleh sesudah tugas selesai', async () => {
    const { t, pid } = await siapkan({ atasan: 2, bawahan: 1, terusan: 0, lokasi: 1 });
    const a = await susun(t, pid);
    const v1 = a.variasi[0]!;
    const atasan = v1.atasan_id!;
    // Belum ada hasil 'siap': hanya tugas yang sedang jalan (gambar masih dibuat dan sudah ditagih).
    let selesai!: () => void;
    const tahan = new Promise<void>((r) => (selesai = r));
    t.mt2.deps.antrean.tambah({ jenis: 'adegan', jalur: 'ai', project_id: pid, brand_id: 'b1', label: 'uji', sasaran: `${v1.variasi_id}/a1`, harga: 700, jalan: () => tahan });
    const base = `/api/mt2/proyek/${pid}/produk/${atasan}`;
    await expect(t.panggil('POST', `${base}/hapus`, {})).rejects.toMatchObject({ status: 409, message: expect.stringContaining('masih dibuat') });
    await expect(t.panggil('POST', `${base}/atur`, { jenis: 'bawahan' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('masih dibuat') });
    const tengah = (await t.panggil<{ proyek: Mt2ProyekView }>('GET', `/api/mt2/proyek/${pid}`)).proyek;
    expect(tengah.produk.some((p) => p.produk_id === atasan)).toBe(true);
    expect(tengah.variasi.find((x) => x.variasi_id === v1.variasi_id)?.aktif).toBe(true);
    selesai();
    await t.diam();
    await t.panggil('POST', `${base}/hapus`, {}); // tugas selesai tanpa hasil: tidak ada yang hilang
  });
});
