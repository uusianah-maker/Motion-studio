// PK-3 (Beat Spot ikut video contoh): logika pola — validasi, geser ±1 ketukan, hapus / tambah adegan,
// pola dari hasil baca mesin (§33.2). Murni, tanpa berkas.
import { describe, expect, it } from 'vitest';
import { isStorageError } from '../src/storage/errors.js';
import { POLA_LIMITS, type Pola, adaUbah, polaDariBaca, polaDetik, polaKeTanda, polaKetukan, polaTampil, terapkanUbah, validatePola, validateUbah } from '../src/storage/pola.js';

const code = (fn: () => unknown) => {
  try {
    fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? e.code : `RAW:${String(e)}`;
  }
};
const A = (jalan: number, diam: number, i = 1) => ({ id: `a${i}`, jalan_ketukan: jalan, diam_ketukan: diam });
const pola = (...a: [number, number][]): Pola => ({ schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: 119.93, ketukan_mulai: 0, adegan: a.map(([j, d], i) => A(j, d, i + 1)) });
const jd = (p: Pola) => p.adegan.map((a) => `${a.jalan_ketukan}-${a.diam_ketukan}`).join(' ');

/** Hasil baca mesin seperti video contoh PRD §4 (KONTRAK §33.2): ketukan ganti 2/10/18/26/34/42, batas 6/13/21/29/38/45. */
const ganti = [2, 10, 18, 26, 34, 42];
const akhir = [6, 13, 21, 29, 38, 45];
const baca = () => ({
  schema: 'beatspot-pola-baca/1',
  video: { durasi: 23.43, fps: 30, lebar: 720, tinggi: 1280 },
  tempo: { bpm: 119.93, detik_per_ketukan: 0.5003, ketukan_pertama: 0.54 },
  ketukan_mulai: 0,
  ketukan_akhir: 45,
  adegan: ganti.map((g, i) => ({ no: i + 1, ketukan_mulai: i === 0 ? 0 : akhir[i - 1], ketukan_ganti: g, ketukan_akhir: akhir[i] })),
  potongan_semu: [{ id: 's1', detik: 11.67, ketukan: 22, adegan: 4 }],
});

describe('PK-3 validatePola', () => {
  it('menerima pola sah dan menolak yang rusak (pesan bahasa Indonesia, EDIT_INVALID)', () => {
    expect(validatePola(pola([2, 4], [4, 3]))).toMatchObject({ schema: 'beatspot-pola/1' });
    const ok = pola([2, 4]);
    const salah: unknown[] = [
      null,
      [],
      { ...ok, schema: 'x' },
      { ...ok, asal: 'lain' },
      { ...ok, bpm: 10 },
      { ...ok, bpm: 'a' },
      { ...ok, ketukan_mulai: -1 },
      { ...ok, ketukan_mulai: 1.5 },
      { ...ok, adegan: [] },
      { ...ok, adegan: Array.from({ length: 16 }, (_, i) => A(1, 1, i + 1)) },
      { ...ok, adegan: [A(0, 4)] },
      { ...ok, adegan: [A(17, 4)] },
      { ...ok, adegan: [A(2, 17)] },
      { ...ok, adegan: [A(2, -1)] },
      { ...ok, adegan: [A(2.5, 1)] },
      { ...ok, adegan: [A(2, 0)] }, // tidak ada diam sama sekali
      { ...ok, adegan: [A(2, 4, 1), A(2, 4, 1)] }, // id kembar
      { ...ok, adegan: [{ ...A(2, 4), id: 'x1' }] },
      { ...ok, adegan: [{ ...A(2, 4), extra: 1 }] },
      { ...ok, extra: 1 },
    ];
    for (const s of salah) expect(code(() => validatePola(s)), JSON.stringify(s).slice(0, 60)).toBe('EDIT_INVALID');
    expect(code(() => validatePola({ ...ok, adegan: [A(2, 0, 1), A(1, 1, 2)] }))).toBe('OK'); // diam 0 boleh selama ada satu yang punya diam
    expect(code(() => validatePola({ ...ok, adegan: Array.from({ length: 15 }, (_, i) => A(1, 1, i + 1)) }))).toBe('OK');
  });

  it('hitungan ketukan, detik, dan tanda g/f di garis ketukan', () => {
    const p = pola([2, 4], [4, 3]);
    expect(polaKetukan(p)).toBe(13);
    expect(polaDetik(p)).toBeCloseTo((13 * 60) / 119.93, 2);
    expect(polaKeTanda(p).map((t) => `${t.id}@${t.k}`)).toEqual(['g1@2', 'f1@6', 'g2@10', 'f2@13']);
    expect(polaTampil(p).map((a) => [a.ketukan_mulai, a.ketukan_ganti, a.ketukan_akhir])).toEqual([[0, 2, 6], [6, 10, 13]]);
  });
});

describe('PK-3 geser / hapus / tambah', () => {
  it('geser titik ganti baju ±1: jalan dan diam bertukar, jumlah ketukan tetap', () => {
    const p = pola([2, 4], [4, 3]);
    const r = terapkanUbah(p, { geser: [{ id: 'g1', delta: 1 }] });
    expect(jd(r.pola)).toBe('3-3 4-3');
    expect(polaKetukan(r.pola)).toBe(polaKetukan(p));
    expect(jd(terapkanUbah(p, { geser: [{ id: 'g2', delta: -1 }] }).pola)).toBe('2-4 3-4');
    expect(jd(terapkanUbah(p, { geser: [{ id: 'g1', delta: 1 }, { id: 'g1', delta: 1 }, { id: 'g1', delta: -1 }] }).pola)).toBe('3-3 4-3');
    expect(jd(p as Pola)).toBe('2-4 4-3'); // masukan tidak berubah
  });

  it('geser titik ganti footage: diam adegan itu dan jalan adegan berikutnya bertukar; adegan terakhir hanya diamnya', () => {
    const p = pola([2, 4], [4, 3]);
    expect(jd(terapkanUbah(p, { geser: [{ id: 'f1', delta: 1 }] }).pola)).toBe('2-5 3-3');
    expect(jd(terapkanUbah(p, { geser: [{ id: 'f1', delta: -1 }] }).pola)).toBe('2-3 5-3');
    const akhirBaru = terapkanUbah(p, { geser: [{ id: 'f2', delta: 1 }] }).pola;
    expect(jd(akhirBaru)).toBe('2-4 4-4');
    expect(polaKetukan(akhirBaru)).toBe(14);
  });

  it('geser yang melanggar batas ditolak utuh (tidak ada hasil separuh jadi)', () => {
    const p = pola([1, 4], [4, 16]);
    expect(code(() => terapkanUbah(p, { geser: [{ id: 'g1', delta: -1 }] }))).toBe('EDIT_INVALID'); // jalan 0
    expect(code(() => terapkanUbah(p, { geser: [{ id: 'g2', delta: -1 }] }))).toBe('EDIT_INVALID'); // diam 17
    expect(code(() => terapkanUbah(p, { geser: [{ id: 'f1', delta: 1 }, { id: 'f1', delta: 1 }, { id: 'f1', delta: 1 }, { id: 'f1', delta: 1 }, { id: 'f1', delta: 1 }] }))).toBe('EDIT_INVALID'); // jalan a2 jadi 0 pada langkah ke-5
    expect(code(() => terapkanUbah(p, { geser: [{ id: 'g9', delta: 1 }] }))).toBe('EDIT_INVALID'); // tidak ada
    // satu-satunya diam jadi 0 → pola tidak sah
    expect(code(() => terapkanUbah(pola([2, 1]), { geser: [{ id: 'g1', delta: 1 }] }))).toBe('EDIT_INVALID');
  });

  it('hapus adegan: ketukannya menyambung ke diam adegan sebelumnya (adegan pertama: ke jalan berikutnya); id dinomori ulang', () => {
    const p = pola([2, 4], [4, 3], [5, 3]);
    const tengah = terapkanUbah(p, { hapus: ['a2'] }).pola;
    expect(jd(tengah)).toBe('2-11 5-3');
    expect(tengah.adegan.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(polaKetukan(tengah)).toBe(polaKetukan(p));
    const depan = terapkanUbah(p, { hapus: ['a1'] }).pola;
    expect(jd(depan)).toBe('10-3 5-3');
    expect(code(() => terapkanUbah(p, { hapus: ['a2', 'a3'] }))).toBe('EDIT_INVALID'); // diam a1 jadi 19
    expect(code(() => terapkanUbah(p, { hapus: ['a7'] }))).toBe('EDIT_INVALID');
    expect(code(() => terapkanUbah(pola([2, 4]), { hapus: ['a1'] }))).toBe('EDIT_INVALID'); // tinggal satu
    expect(code(() => terapkanUbah(pola([2, 14], [4, 3]), { hapus: ['a2'] }))).toBe('EDIT_INVALID'); // diam jadi 17
    expect(code(() => terapkanUbah(pola([2, 4], [15, 3]), { hapus: ['a1'] }))).toBe('EDIT_INVALID'); // jalan jadi 21
  });

  it('tambah adegan = salinan adegan terakhir di akhir (maks 5, total maks 15) dan peringatan melebihi sound', () => {
    const p = pola([2, 4], [4, 3]);
    const r = terapkanUbah(p, { tambah: 2 });
    expect(jd(r.pola)).toBe('2-4 4-3 4-3 4-3');
    expect(r.pola.adegan.map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(r.peringatan).toEqual([]);
    const pj = terapkanUbah(p, { tambah: 2 }, { durasi_sound: 8 });
    expect(pj.peringatan[0]).toMatch(/lebih panjang dari sound/);
    expect(terapkanUbah(p, { tambah: 0 }).pola).toEqual(p);
    expect(code(() => terapkanUbah(pola(...Array.from({ length: 14 }, () => [1, 1] as [number, number])), { tambah: 2 }))).toBe('EDIT_INVALID');
    // urutan: geser → hapus → tambah
    // geser g2 → 5-2; hapus a1 → a2 jadi pertama dan jalannya +6 = 11; tambah 1 = salinan 11-2
    expect(jd(terapkanUbah(p, { geser: [{ id: 'g2', delta: 1 }], hapus: ['a1'], tambah: 1 }).pola)).toBe('11-2 11-2');
  });

  it('validateUbah: bentuk dan batas masukan dari browser', () => {
    expect(validateUbah(undefined)).toEqual({});
    expect(adaUbah(validateUbah({}))).toBe(false);
    expect(adaUbah(validateUbah({ tambah: 1 }))).toBe(true);
    const salah: unknown[] = [
      [],
      { x: 1 },
      { geser: 'a' },
      { geser: [{ id: 'g1', delta: 2 }] },
      { geser: [{ id: 'g1', delta: 0 }] },
      { geser: [{ id: 'a1', delta: 1 }] },
      { geser: [{ id: 'g1', delta: 1, x: 1 }] },
      { geser: Array.from({ length: POLA_LIMITS.ubahMaks + 1 }, () => ({ id: 'g1', delta: 1 })) },
      { hapus: ['g1'] },
      { hapus: ['a1', 'a1'] },
      { hapus: 'a1' },
      { tambah: 6 },
      { tambah: -1 },
      { tambah: 1.5 },
      { tambah: '1' },
    ];
    for (const s of salah) expect(code(() => validateUbah(s)), JSON.stringify(s).slice(0, 60)).toBe('EDIT_INVALID');
  });
});

describe('PK-3 pola dari hasil baca mesin (video contoh)', () => {
  it('video contoh asli: jalan 2-4-5-5-5-4, diam 4-3-3-3-4-3, potongan semu tidak memecah adegan', () => {
    const r = polaDariBaca(baca());
    expect(jd(r.pola)).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    expect(r.pola).toMatchObject({ schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: 119.93, ketukan_mulai: 0 });
    expect(polaKetukan(r.pola)).toBe(45);
    expect(r.semu).toEqual([{ id: 's1', detik: 11.67, ketukan: 22, adegan: 4 }]);
    expect(r.durasi).toBe(23.43);
  });

  it('pecah potongan semu s1: adegan 4 jadi dua (potongan pertama 1 ketukan tanpa diam), jumlah ketukan tetap', () => {
    const r = polaDariBaca(baca(), { pecah: ['s1'] });
    expect(jd(r.pola)).toBe('2-4 4-3 5-3 1-0 4-3 5-4 4-3');
    expect(polaKetukan(r.pola)).toBe(45);
    expect(r.pola.adegan).toHaveLength(7);
  });

  it('tolak: schema asing, ketukan tidak berurutan, id potongan semu yang tidak ada', () => {
    expect(code(() => polaDariBaca({ ...baca(), schema: 'x' }))).toBe('EDIT_INVALID');
    expect(code(() => polaDariBaca(null))).toBe('EDIT_INVALID');
    const b = baca();
    b.adegan[1]!.ketukan_ganti = 5; // ganti sebelum mulai
    expect(code(() => polaDariBaca(b))).toBe('EDIT_INVALID');
    expect(code(() => polaDariBaca(baca(), { pecah: ['s9'] }))).toBe('EDIT_INVALID');
    const lebar = baca();
    lebar.adegan[0]!.ketukan_ganti = 20; // jalan 20 ketukan > 16
    lebar.adegan[0]!.ketukan_akhir = 24;
    expect(code(() => polaDariBaca(lebar))).toBe('EDIT_INVALID');
    const tanpaTempo = { ...baca(), tempo: {} };
    expect(code(() => polaDariBaca(tanpaTempo))).toBe('EDIT_INVALID');
  });
});
