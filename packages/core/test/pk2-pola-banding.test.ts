// PK-2 (Beat Spot ikut video contoh): banding hasil sistem vs jawaban AI pemeriksa, jawaban AI yang
// tidak dipercaya, dan pola akhir dari pilihan tim. Murni (tanpa berkas, tanpa AI sungguhan).
import { describe, expect, it } from 'vitest';
import { isStorageError } from '../src/storage/errors.js';
import { polaDariBaca } from '../src/storage/pola.js';
import { type AiPola, type PolaBaca, bandingkanPola, ketukanTerdekat, polaAkhir, tandaKeAdegan, validateAiPola, validatePolaBaca } from '../src/storage/polaBanding.js';

const code = (fn: () => unknown) => {
  try {
    fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? e.code : `RAW:${String(e)}`;
  }
};

const SPB = 0.5003;
const ganti = [2, 10, 18, 26, 34, 42];
const akhir = [6, 13, 21, 29, 38, 45];
const gDetik = [1.47, 5.43, 9.47, 13.4, 17.43, 21.5];
const fDetik = [3.7, 7.2, 10.9, 15.07, 19.73];
/** Hasil baca mesin seperti video contoh PRD §4 (KONTRAK §33.2). */
const bacaMesin = (): unknown => ({
  schema: 'beatspot-pola-baca/1',
  video: { durasi: 23.43, fps: 30, lebar: 720, tinggi: 1280 },
  tempo: { bpm: 119.93, detik_per_ketukan: SPB, ketukan_pertama: 0.54, ketukan: Array.from({ length: 46 }, (_, i) => Math.round((0.54 + i * SPB) * 1000) / 1000) },
  ketukan_mulai: 0,
  ketukan_akhir: 45,
  adegan: ganti.map((g, i) => ({ no: i + 1, mulai: 0, ganti: gDetik[i], akhir: fDetik[i] ?? 23.43, ketukan_mulai: i === 0 ? 0 : akhir[i - 1], ketukan_ganti: g, ketukan_akhir: akhir[i], dibulatkan: false })),
  titik: [
    ...gDetik.map((d, i) => ({ id: `g${i + 1}`, jenis: 'ganti_baju', detik: d, ketukan: ganti[i], adegan: i + 1, beda: 30, gambar: { sebelum: `pola/titik_g${i + 1}_sebelum.jpg`, sesudah: `pola/titik_g${i + 1}_sesudah.jpg` } })),
    ...fDetik.map((d, i) => ({ id: `f${i + 1}`, jenis: 'ganti_footage', detik: d, ketukan: akhir[i], adegan: i + 1, beda: 50, gambar: { sebelum: `pola/titik_f${i + 1}_sebelum.jpg`, sesudah: `pola/titik_f${i + 1}_sesudah.jpg` } })),
  ],
  potongan_semu: [{ id: 's1', detik: 11.67, ketukan: 22, adegan: 4, deteksi: 'bingkai_ganda', gambar: { sebelum: 'pola/titik_s1_sebelum.jpg', sesudah: 'pola/titik_s1_sesudah.jpg' } }],
  diam: [{ dari: 1.47, sampai: 3.7 }],
  lembar: [{ file: 'pola/lembar_01.jpg', dari: 0, sampai: 6 }],
  peringatan: [],
});
const baca = (): PolaBaca => validatePolaBaca(bacaMesin());
const T = (detik: number, alasan = 'ok') => ({ detik, alasan });
/** AI yang persis sama dengan sistem (selisih ≤ 1 ketukan di semua titik, potongan semu tidak disebut). */
const aiSama = (): AiPola => ({ ganti_baju: gDetik.map((d) => T(d)), ganti_footage: fDetik.map((d) => T(d)), potongan_semu: [], diam: [], catatan: '', dibuang: 0 });
const ringkas = (g: ReturnType<typeof bandingkanPola>) => Object.fromEntries(g.butir.map((b) => [b.id, `${b.status}/${b.warna}/${b.bawaan}`]));

describe('validatePolaBaca', () => {
  it('menerima hasil mesin video contoh: 6 adegan, nama gambar tanpa .jpg', () => {
    const b = baca();
    expect(b.adegan.map((a) => `${a.jalan_ketukan}-${a.diam_ketukan}`).join(' ')).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    expect(b.titik).toHaveLength(11);
    expect(b.titik[0]!.gambar).toEqual({ sebelum: 'titik_g1_sebelum', sesudah: 'titik_g1_sesudah' });
    expect(b.semu[0]).toMatchObject({ id: 's1', ketukan: 22, adegan: 4 });
    expect(b.lembar[0]!.file).toBe('lembar_01');
  });
  it('menolak yang rusak; nama gambar di luar daftar dibuang, tidak dipercaya', () => {
    const rusak = (f: (o: Record<string, unknown>) => void) => {
      const o = bacaMesin() as Record<string, unknown>;
      f(o);
      return code(() => validatePolaBaca(o));
    };
    expect(rusak((o) => (o.schema = 'lain'))).toBe('EDIT_INVALID');
    expect(rusak((o) => (o.adegan = []))).toBe('EDIT_INVALID');
    expect(rusak((o) => (o.adegan = Array.from({ length: 16 }, () => (o.adegan as unknown[])[0])))).toBe('EDIT_INVALID');
    expect(rusak((o) => ((o.tempo as Record<string, unknown>).bpm = 'cepat'))).toBe('EDIT_INVALID');
    expect(rusak((o) => ((o.tempo as Record<string, unknown>).ketukan = [1]))).toBe('EDIT_INVALID');
    expect(rusak((o) => (o.ketukan_akhir = 0))).toBe('EDIT_INVALID');
    const o = bacaMesin() as { titik: { gambar: unknown }[]; lembar: { file: string }[] };
    o.titik[0]!.gambar = { sebelum: '../../rahasia.jpg', sesudah: 'pola/titik_g1_sesudah.jpg' };
    o.lembar.push({ file: 'C:/Users/x/lembar_02.jpg' });
    const b = validatePolaBaca(o);
    expect(b.titik[0]!.gambar).toBeNull();
    expect(b.lembar).toHaveLength(1);
  });
  it('ketukanTerdekat: di dalam daftar, sebelum pertama = 0, di luar daftar diperpanjang', () => {
    const b = baca();
    expect(ketukanTerdekat(b, 1.47)).toBe(2);
    expect(ketukanTerdekat(b, 0.1)).toBe(0);
    expect(ketukanTerdekat(b, 0.54 + 50 * SPB)).toBe(50);
  });
});

describe('validateAiPola (jawaban AI tidak dipercaya)', () => {
  it('jawaban sah dipakai; entri rusak / di luar durasi dibuang saja', () => {
    const a = validateAiPola(
      { ganti_baju: [{ detik: 1.5, alasan: 'baju berubah' }, { detik: 99, alasan: 'di luar' }, { alasan: 'tanpa waktu' }, '5,5', { detik: -1 }], ganti_footage: [{ detik: '3.7' }], potongan_semu: [], diam: [{ dari: 1.5, sampai: 3.7 }, { dari: 5, sampai: 4 }], catatan: 'oke' },
      23.43,
    );
    expect(a.ganti_baju.map((t) => t.detik)).toEqual([1.5, 5.5]);
    expect(a.ganti_footage).toEqual([{ detik: 3.7, alasan: '' }]);
    expect(a.diam).toEqual([{ dari: 1.5, sampai: 3.7 }]);
    expect(a.dibuang).toBe(4);
  });
  it('bukan objek / tanpa satu pun daftar pemeriksaan = ditolak; daftar kosong sah (AI bilang tidak ada)', () => {
    for (const x of [null, 'teks', [], {}, { catatan: 'halo' }, { ganti_baju: 'salah' }]) expect(code(() => validateAiPola(x, 20)), JSON.stringify(x)).toBe('EDIT_INVALID');
    expect(code(() => validateAiPola({ ganti_baju: [] }, 20))).toBe('OK');
  });
  it('teks dari model dibersihkan: karakter kontrol, path lokal, panjang', () => {
    const a = validateAiPola({ ganti_baju: [{ detik: 1, alasan: `lihat D:\\VIBECODING\\rahasia\\x.mp4\u0000\n${'a'.repeat(300)}` }], catatan: 'C:\\Users\\distc\\kunci.txt ' + 'b'.repeat(500) }, 10);
    expect(a.ganti_baju[0]!.alasan).not.toMatch(/VIBECODING|\n/);
    expect(a.ganti_baju[0]!.alasan.includes(String.fromCharCode(0))).toBe(false);
    expect(a.ganti_baju[0]!.alasan.length).toBeLessThanOrEqual(120);
    expect(a.catatan).not.toMatch(/distc/);
    expect(a.catatan.length).toBeLessThanOrEqual(300);
  });
});

describe('bandingkanPola', () => {
  it('AI sama dengan sistem: semua titik hijau (sepakat); potongan semu tidak didukung AI = kuning, bawaan satu adegan', () => {
    const g = bandingkanPola(baca(), aiSama());
    expect(g.ai_aktif).toBe(true);
    const r = ringkas(g);
    for (const id of ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'f1', 'f2', 'f3', 'f4', 'f5']) expect(r[id], id).toBe('sepakat/hijau/sistem');
    expect(r.s1).toBe('hanya_sistem/kuning/ai');
    expect(g.ringkasan).toEqual({ sepakat: 6, perlu_dipilih: 1, total_titik_ganti: 6 });
    expect(g.teks).toBe('Sepakat di 6 titik ganti baju · 1 potongan lain perlu dipilih');
    const akhir = polaAkhir(baca(), g);
    expect(akhir.masalah).toEqual([]);
    // sama persis dengan pola dari hasil baca (potongan semu digabung)
    expect(akhir.pola).toEqual(polaDariBaca(bacaMesin()).pola);
  });
  it('selisih 1 ketukan tetap sepakat (hijau); 2 ketukan = beda_waktu kuning, bawaan ikut sistem', () => {
    const ai = aiSama();
    ai.ganti_baju[0] = T(1.47 + SPB); // g1: +1 ketukan
    ai.ganti_baju[1] = T(5.43 + 2 * SPB); // g2: +2 ketukan
    const g = bandingkanPola(baca(), ai);
    expect(ringkas(g).g1).toBe('sepakat/hijau/sistem');
    expect(ringkas(g).g2).toBe('beda_waktu/kuning/sistem');
    const b = g.butir.find((x) => x.id === 'g2')!;
    expect(b.sistem!.k).toBe(10);
    expect(b.ai!.k).toBe(12);
    // pilihan 'ai' memakai ketukan AI: jalan 4 → 6, diam 3 → 1
    const dipilih = bandingkanPola(baca(), ai, { pilihan: { g2: 'ai' } });
    expect(polaAkhir(baca(), dipilih).pola!.adegan[1]).toMatchObject({ jalan_ketukan: 6, diam_ketukan: 1 });
    expect(polaAkhir(baca(), g).pola!.adegan[1]).toMatchObject({ jalan_ketukan: 4, diam_ketukan: 3 });
  });
  it('selisih lebih dari 3 ketukan = tidak dipasangkan: hanya_sistem dan hanya_ai (kuning); hanya_ai tidak dipakai kecuali dipilih', () => {
    const ai = aiSama();
    ai.ganti_baju[2] = T(9.47 + 6 * SPB); // g3 jauh
    const g = bandingkanPola(baca(), ai);
    const r = ringkas(g);
    expect(r.g3).toBe('hanya_sistem/kuning/sistem');
    const aiOnly = g.butir.find((b) => b.status === 'hanya_ai')!;
    expect(aiOnly).toMatchObject({ jenis: 'ganti_baju', warna: 'kuning', bawaan: 'sistem', sistem: null });
    expect(aiOnly.id).toBe('ai-ganti_baju-3');
    expect(aiOnly.adegan).toBeGreaterThan(0);
    // bawaan: sama dengan pola sistem
    expect(polaAkhir(baca(), g).pola).toEqual(polaDariBaca(bacaMesin()).pola);
    // dipilih 'ai' untuk g3 (AI tidak melihat titik itu, g3 hilang): adegan 3 jalan penuh 8 ketukan tanpa diam
    const hilang = polaAkhir(baca(), bandingkanPola(baca(), ai, { pilihan: { g3: 'ai' } }));
    expect(hilang.pola).not.toBeNull();
    expect(hilang.pola!.adegan[2]).toMatchObject({ jalan_ketukan: 8, diam_ketukan: 0 });
    // titik AI dipakai di samping g4 (sama-sama ganti baju di adegan 4) = dua ganti baju tanpa ganti footage = tidak sah
    const ganda = polaAkhir(baca(), bandingkanPola(baca(), ai, { pilihan: { 'ai-ganti_baju-3': 'ai' } }));
    expect(ganda.pola).toBeNull();
    expect(ganda.masalah[0]).toMatch(/Dua titik ganti baju/);
  });
  it('dua titik ganti baju tanpa ganti footage di antaranya = pola tidak sah (bukan galat), dengan pesan', () => {
    const ai = aiSama();
    ai.ganti_baju.push(T(8)); // titik ekstra di adegan 2 (jalan 4, diam 3 di 7,2): ketukan 15 di adegan 3? cari yang membuat dua ganti
    const g = bandingkanPola(baca(), ai, { pilihan: Object.fromEntries(bandingkanPola(baca(), ai).butir.filter((b) => b.status === 'hanya_ai').map((b) => [b.id, 'ai' as const])) });
    const p = polaAkhir(baca(), g);
    expect(p.pola).toBeNull();
    expect(p.masalah[0]).toMatch(/Dua titik ganti baju/);
  });
  it('potongan semu: AI menyebutnya ganti footage = sepakat (hijau, dipecah); AI menyebut potongan semu / diam = kuning satu adegan', () => {
    const ai = aiSama();
    ai.ganti_footage.push(T(11.67));
    const sepakat = bandingkanPola(baca(), ai);
    expect(ringkas(sepakat).s1).toBe('sepakat/hijau/sistem');
    expect(sepakat.butir.filter((b) => b.status === 'hanya_ai')).toHaveLength(0);
    const p = polaAkhir(baca(), sepakat).pola!;
    expect(p.adegan).toHaveLength(7); // adegan 4 dipecah: jalan sampai ketukan 22, lalu sisanya
    expect(p.adegan[3]).toMatchObject({ jalan_ketukan: 1, diam_ketukan: 0 });
    expect(polaDariBaca(bacaMesin(), { pecah: ['s1'] }).pola).toEqual(p);
    // AI menyebut potongan_semu = beri alasan, tetap kuning dan bawaan satu adegan
    const semuAi = aiSama();
    semuAi.potongan_semu.push(T(11.67, 'orang sama, kamera bergeser'));
    const s = bandingkanPola(baca(), semuAi).butir.find((b) => b.id === 's1')!;
    expect(s).toMatchObject({ status: 'hanya_sistem', warna: 'kuning', bawaan: 'ai' });
    expect(s.ai!.alasan).toMatch(/kamera/);
    // tim memilih pecah
    expect(polaAkhir(baca(), bandingkanPola(baca(), semuAi, { pilihan: { s1: 'sistem' } })).pola!.adegan).toHaveLength(7);
  });
  it('AI mati / gagal (ai null): semua butir abu, pola sama dengan sistem, pesan "AI tidak memeriksa"', () => {
    const g = bandingkanPola(baca(), null);
    expect(g.ai_aktif).toBe(false);
    expect(g.butir.every((b) => b.warna === 'abu' && b.status === 'tanpa_ai' && b.ai === null)).toBe(true);
    expect(g.teks).toMatch(/AI tidak memeriksa/);
    expect(g.ringkasan.perlu_dipilih).toBe(0);
    expect(polaAkhir(baca(), g).pola).toEqual(polaDariBaca(bacaMesin()).pola);
  });
  it('satu temuan AI hanya dipakai sekali (dua titik sistem berdekatan tidak berbagi)', () => {
    const ai = aiSama();
    ai.ganti_footage = [T(3.7)]; // hanya satu AI untuk lima titik f
    const g = bandingkanPola(baca(), ai);
    expect(g.butir.filter((b) => b.jenis === 'ganti_footage' && b.status === 'sepakat')).toHaveLength(1);
    expect(g.butir.filter((b) => b.jenis === 'ganti_footage' && b.status === 'hanya_sistem')).toHaveLength(4);
  });
});

describe('tandaKeAdegan', () => {
  it('dua batas berurutan = adegan tanpa diam; dua ganti berurutan = tidak sah; terlalu pendek = tidak sah', () => {
    expect(tandaKeAdegan([{ id: 'f1', jenis: 'batas', k: 3 }, { id: 'g2', jenis: 'ganti', k: 5 }], 0, 8)).toEqual([
      { jalan_ketukan: 3, diam_ketukan: 0 },
      { jalan_ketukan: 2, diam_ketukan: 3 },
    ]);
    expect(code(() => tandaKeAdegan([{ id: 'g1', jenis: 'ganti', k: 2 }, { id: 'g2', jenis: 'ganti', k: 4 }], 0, 8))).toBe('EDIT_INVALID');
    expect(code(() => tandaKeAdegan([{ id: 'g1', jenis: 'ganti', k: 0 }], 0, 8))).toBe('OK'); // di luar video: diabaikan, sisa jadi satu adegan jalan
    expect(code(() => tandaKeAdegan([{ id: 'g1', jenis: 'ganti', k: 2 }, { id: 'f1', jenis: 'batas', k: 2 }], 0, 8))).toBe('EDIT_INVALID');
  });
});

describe('bandingkanPola: AI hanya melihat sebagian video', () => {
  const ai: AiPola = { ganti_baju: gDetik.map((d) => T(d)), ganti_footage: fDetik.map((d) => T(d)), potongan_semu: [], diam: [], catatan: '', dibuang: 0 };
  it('titik sesudah batas lihat = abu (tanpa_ai), bukan hanya_sistem kuning; titik di dalam tetap dibanding', () => {
    const g = bandingkanPola(baca(), ai, { terlihatSampai: 12 });
    const b = Object.fromEntries(g.butir.map((x) => [x.id, x]));
    expect(b.g1!.status).toBe('sepakat');
    expect(b.f3!.status).toBe('sepakat'); // 10,9 dtk
    for (const id of ['g4', 'g5', 'g6', 'f4', 'f5']) expect([id, b[id]!.status, b[id]!.warna]).toEqual([id, 'tanpa_ai', 'abu']);
    expect(b.s1!.status).toBe('hanya_sistem'); // 11,67 dtk masih di dalam 12 -> tetap dibanding
  });
  it('potongan semu di luar rentang abu; di dalam rentang tetap kuning; tanpa batas = perilaku lama', () => {
    expect(bandingkanPola(baca(), ai, { terlihatSampai: 11 }).butir.find((x) => x.id === 's1')!.warna).toBe('abu');
    expect(bandingkanPola(baca(), ai, { terlihatSampai: 12 }).butir.find((x) => x.id === 's1')!.warna).toBe('kuning');
    const penuh = bandingkanPola(baca(), ai);
    expect(penuh.terlihat_sampai).toBeNull();
    expect(penuh.butir.filter((x) => x.warna === 'abu')).toHaveLength(0);
    expect(bandingkanPola(baca(), ai, { terlihatSampai: null }).teks).toBe(penuh.teks);
  });
  it('teks memuat rentang; AI mati = batas diabaikan', () => {
    expect(bandingkanPola(baca(), ai, { terlihatSampai: 12 }).teks).toMatch(/AI hanya memeriksa 0–12 dtk/);
    const mati = bandingkanPola(baca(), null, { terlihatSampai: 12 });
    expect(mati.terlihat_sampai).toBeNull();
    expect(mati.teks).toBe('AI tidak memeriksa; memakai hasil sistem');
  });
});
