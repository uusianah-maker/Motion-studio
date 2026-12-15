/**
 * Pola Beat Spot "ganti baju ikut video contoh" (KONTRAK-ENGINE §33.3, PRD P1–P3).
 *
 * Satu pola = urutan adegan, tiap adegan `jalan_ketukan` (orang berjalan) lalu `diam_ketukan` (diam
 * seperti foto, baju berganti di awalnya). Isinya HANYA hitungan ketukan; waktu nyata dihitung
 * mesin dari sound. Ganti baju jatuh di batas ketukan, jadi selalu tepat di ketukan.
 *
 * Modul ini murni (tanpa berkas): validasi pola, ubah pola (geser ±1 ketukan, hapus / tambah
 * adegan, pecah potongan semu), dan pola dari hasil baca mesin. Penyimpanan per brand ada di
 * `polaSimpan.ts`.
 */
import { StorageError } from './errors.js';

export const POLA_LIMITS = { adegan: 15, jalanMin: 1, jalanMaks: 16, diamMin: 0, diamMaks: 16, tambahMaks: 5, ubahMaks: 64, ketukanMulaiMaks: 64 } as const;
export const POLA_ASAL = ['video_contoh', 'tersimpan'] as const;
export type PolaAsal = (typeof POLA_ASAL)[number];

export interface PolaAdegan {
  id: string;
  jalan_ketukan: number;
  diam_ketukan: number;
}
export interface Pola {
  schema: 'beatspot-pola/1';
  asal: PolaAsal;
  bpm: number;
  ketukan_mulai: number;
  adegan: PolaAdegan[];
}

/** Pola bawaan lama (§29): tiap footage jalan 4 ketukan, diam 4 ketukan, ditutup kartu foto katalog 4 ketukan. */
export const POLA_LAMA_444 = { id: 'lama-444', nama: 'Pola 4-4-4 (lama)', jalan_ketukan: 4, diam_ketukan: 4, penutup_ketukan: 4, maks_footage: 5 } as const;

function bad(msg: string): never {
  throw new StorageError('EDIT_INVALID', msg);
}
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const ADEGAN_ID = /^a\d{1,2}$/;

/** Pola dari sumber yang tidak dipercaya (berkas / browser): setiap field diperiksa. */
export function validatePola(x: unknown, what = 'pola'): Pola {
  if (!isObj(x)) return bad(`${what} harus objek`);
  const extra = Object.keys(x).filter((k) => !['schema', 'asal', 'bpm', 'ketukan_mulai', 'adegan'].includes(k));
  if (extra.length) bad(`${what}: ada isian yang tidak dikenal`);
  if (x.schema !== 'beatspot-pola/1') bad(`${what}: format pola tidak dikenal`);
  if (!POLA_ASAL.includes(x.asal as PolaAsal)) bad(`${what}: asal pola tidak dikenal`);
  if (typeof x.bpm !== 'number' || !Number.isFinite(x.bpm) || x.bpm < 40 || x.bpm > 250) bad(`${what}: tempo harus 40–250 ketukan per menit`);
  if (!isInt(x.ketukan_mulai) || x.ketukan_mulai < 0 || x.ketukan_mulai > POLA_LIMITS.ketukanMulaiMaks) bad(`${what}: ketukan awal harus bilangan bulat 0–${POLA_LIMITS.ketukanMulaiMaks}`);
  if (!Array.isArray(x.adegan) || x.adegan.length < 1 || x.adegan.length > POLA_LIMITS.adegan) bad(`${what}: harus punya 1–${POLA_LIMITS.adegan} adegan`);
  const ids = new Set<string>();
  const adegan = (x.adegan as unknown[]).map((a, i): PolaAdegan => {
    if (!isObj(a)) return bad(`${what}: adegan ${i + 1} harus objek`);
    const ex = Object.keys(a).filter((k) => !['id', 'jalan_ketukan', 'diam_ketukan'].includes(k));
    if (ex.length) bad(`${what}: adegan ${i + 1} punya isian yang tidak dikenal`);
    if (typeof a.id !== 'string' || !ADEGAN_ID.test(a.id) || ids.has(a.id)) bad(`${what}: nomor adegan ${i + 1} tidak sah atau kembar`);
    ids.add(a.id as string);
    if (!isInt(a.jalan_ketukan) || a.jalan_ketukan < POLA_LIMITS.jalanMin || a.jalan_ketukan > POLA_LIMITS.jalanMaks) bad(`Adegan ${i + 1}: jalan harus ${POLA_LIMITS.jalanMin}–${POLA_LIMITS.jalanMaks} ketukan`);
    if (!isInt(a.diam_ketukan) || a.diam_ketukan < POLA_LIMITS.diamMin || a.diam_ketukan > POLA_LIMITS.diamMaks) bad(`Adegan ${i + 1}: diam harus ${POLA_LIMITS.diamMin}–${POLA_LIMITS.diamMaks} ketukan`);
    return { id: a.id as string, jalan_ketukan: a.jalan_ketukan as number, diam_ketukan: a.diam_ketukan as number };
  });
  if (!adegan.some((a) => a.diam_ketukan >= 1)) bad(`${what}: minimal satu adegan harus punya diam (tempat ganti baju)`);
  return { schema: 'beatspot-pola/1', asal: x.asal as PolaAsal, bpm: x.bpm, ketukan_mulai: x.ketukan_mulai as number, adegan };
}

/** Jumlah ketukan seluruh pola (tanpa ketukan_mulai). */
export const polaKetukan = (p: Pola): number => p.adegan.reduce((n, a) => n + a.jalan_ketukan + a.diam_ketukan, 0);
/** Perkiraan panjang pola dalam detik (60 / bpm per ketukan). */
export const polaDetik = (p: Pola): number => Math.round(((polaKetukan(p) * 60) / p.bpm) * 1000) / 1000;

/**
 * Titik pada garis ketukan (0 = awal pola). `ganti` g<n>: mulai diam adegan n (baju berganti).
 * `batas` f<n>: akhir adegan n (ganti footage; untuk adegan terakhir = akhir pola).
 */
export interface Tanda {
  id: string;
  jenis: 'ganti' | 'batas';
  adegan: number;
  k: number;
}
export function polaKeTanda(p: Pola): Tanda[] {
  const out: Tanda[] = [];
  let k = 0;
  p.adegan.forEach((a, i) => {
    k += a.jalan_ketukan;
    out.push({ id: `g${i + 1}`, jenis: 'ganti', adegan: i + 1, k });
    k += a.diam_ketukan;
    out.push({ id: `f${i + 1}`, jenis: 'batas', adegan: i + 1, k });
  });
  return out;
}

/** Ubahan dari tim. Semua pada pola yang SUDAH ada di server (angka pola tidak pernah dari browser). */
export interface PolaUbah {
  /** Geser satu titik ±1 ketukan per langkah: id g<n> (titik ganti baju) atau f<n> (ganti footage). */
  geser?: { id: string; delta: -1 | 1 }[];
  /** Hapus adegan menurut id (a<n>). Ketukannya disambung ke adegan sebelumnya (atau sesudahnya bila adegan pertama). */
  hapus?: string[];
  /** Tambah N salinan adegan terakhir di akhir (0–5). */
  tambah?: number;
}
export const UBAH_KUNCI = ['geser', 'hapus', 'tambah'] as const;

export function validateUbah(x: unknown): PolaUbah {
  if (x === undefined || x === null) return {};
  if (!isObj(x)) return bad('Perubahan pola tidak sah: muat ulang halaman');
  const extra = Object.keys(x).filter((k) => !(UBAH_KUNCI as readonly string[]).includes(k));
  if (extra.length) bad(`ubah: ada isian yang tidak dikenal`);
  const out: PolaUbah = {};
  if (x.geser !== undefined) {
    if (!Array.isArray(x.geser) || x.geser.length > POLA_LIMITS.ubahMaks) bad(`Daftar geseran tidak sah (maksimal ${POLA_LIMITS.ubahMaks})`);
    out.geser = (x.geser as unknown[]).map((g, i) => {
      if (!isObj(g) || Object.keys(g).some((k) => k !== 'id' && k !== 'delta')) return bad(`titik yang digeser (nomor ${i + 1}) tidak lengkap`);
      if (typeof g.id !== 'string' || !/^[gf]\d{1,2}$/.test(g.id)) bad(`titik yang digeser (nomor ${i + 1}) tidak dikenal`);
      if (g.delta !== -1 && g.delta !== 1) bad(`titik yang digeser (nomor ${i + 1}) harus geser 1 ketukan ke kiri atau kanan`);
      return { id: g.id as string, delta: g.delta as -1 | 1 };
    });
  }
  if (x.hapus !== undefined) {
    if (!Array.isArray(x.hapus) || x.hapus.length > POLA_LIMITS.adegan) bad('daftar adegan yang dihapus tidak sah');
    const seen = new Set<string>();
    out.hapus = (x.hapus as unknown[]).map((h, i) => {
      if (typeof h !== 'string' || !ADEGAN_ID.test(h) || seen.has(h)) return bad(`adegan yang dihapus (nomor ${i + 1}) tidak sah atau kembar`);
      seen.add(h);
      return h;
    });
  }
  if (x.tambah !== undefined) {
    if (!isInt(x.tambah) || x.tambah < 0 || x.tambah > POLA_LIMITS.tambahMaks) bad(`jumlah adegan tambahan harus bilangan bulat 0–${POLA_LIMITS.tambahMaks}`);
    out.tambah = x.tambah as number;
  }
  return out;
}
export const adaUbah = (u: PolaUbah): boolean => Boolean(u.geser?.length || u.hapus?.length || u.tambah);

const clone = (p: Pola): Pola => ({ ...p, adegan: p.adegan.map((a) => ({ ...a })) });
const renumber = (p: Pola): Pola => ({ ...p, adegan: p.adegan.map((a, i) => ({ ...a, id: `a${i + 1}` })) });
const dalam = (n: number, min: number, maks: number) => n >= min && n <= maks;

/**
 * Terapkan ubahan: urutan geser → hapus → tambah, lalu id adegan dinomori ulang (a1…). Hasil selalu
 * lolos `validatePola`; kalau tidak mungkin, galat EDIT_INVALID berbahasa Indonesia (tidak ada
 * hasil separuh jadi). `durasi_sound` (detik, opsional) hanya untuk peringatan.
 */
export function terapkanUbah(pola: Pola, ubah: PolaUbah, opts: { durasi_sound?: number | null } = {}): { pola: Pola; peringatan: string[] } {
  let p = clone(validatePola(pola));
  const peringatan: string[] = [];
  for (const g of ubah.geser ?? []) {
    const n = Number(g.id.slice(1));
    const a = p.adegan[n - 1];
    if (!a) bad(`Titik ${g.id} tidak ada (pola punya ${p.adegan.length} adegan)`);
    const d = g.delta;
    if (g.id[0] === 'g') {
      // titik ganti baju: jalan +d, diam −d (adegan yang sama)
      if (!dalam(a!.jalan_ketukan + d, POLA_LIMITS.jalanMin, POLA_LIMITS.jalanMaks)) bad(`Titik ganti baju adegan ${n} tidak bisa digeser ${d > 0 ? 'ke kanan' : 'ke kiri'}: jalan harus ${POLA_LIMITS.jalanMin}–${POLA_LIMITS.jalanMaks} ketukan`);
      if (!dalam(a!.diam_ketukan - d, POLA_LIMITS.diamMin, POLA_LIMITS.diamMaks)) bad(`Titik ganti baju adegan ${n} tidak bisa digeser ${d > 0 ? 'ke kanan' : 'ke kiri'}: diam harus ${POLA_LIMITS.diamMin}–${POLA_LIMITS.diamMaks} ketukan`);
      a!.jalan_ketukan += d;
      a!.diam_ketukan -= d;
    } else {
      // batas ganti footage: diam adegan ini +d, jalan adegan berikutnya −d (adegan terakhir: hanya diamnya)
      const nx = p.adegan[n];
      if (!dalam(a!.diam_ketukan + d, POLA_LIMITS.diamMin, POLA_LIMITS.diamMaks)) bad(`Titik ganti footage adegan ${n} tidak bisa digeser: diam harus ${POLA_LIMITS.diamMin}–${POLA_LIMITS.diamMaks} ketukan`);
      if (nx && !dalam(nx.jalan_ketukan - d, POLA_LIMITS.jalanMin, POLA_LIMITS.jalanMaks)) bad(`Titik ganti footage adegan ${n} tidak bisa digeser: jalan adegan ${n + 1} harus ${POLA_LIMITS.jalanMin}–${POLA_LIMITS.jalanMaks} ketukan`);
      a!.diam_ketukan += d;
      if (nx) nx.jalan_ketukan -= d;
    }
  }
  for (const id of ubah.hapus ?? []) {
    const i = p.adegan.findIndex((a) => a.id === id);
    if (i < 0) bad(`Adegan ${id} tidak ada`);
    if (p.adegan.length === 1) bad('Adegan terakhir tidak bisa dihapus (pola butuh minimal 1 adegan)');
    const [gone] = p.adegan.splice(i, 1);
    const t = gone!.jalan_ketukan + gone!.diam_ketukan;
    if (i > 0) {
      const prev = p.adegan[i - 1]!;
      if (prev.diam_ketukan + t > POLA_LIMITS.diamMaks) bad(`Adegan ${i + 1} tidak bisa dihapus: diam adegan sebelumnya jadi lebih dari ${POLA_LIMITS.diamMaks} ketukan (hapus dengan menggeser titik dulu)`);
      prev.diam_ketukan += t;
    } else {
      const nx = p.adegan[0]!;
      if (nx.jalan_ketukan + t > POLA_LIMITS.jalanMaks) bad(`Adegan 1 tidak bisa dihapus: jalan adegan berikutnya jadi lebih dari ${POLA_LIMITS.jalanMaks} ketukan`);
      nx.jalan_ketukan += t;
    }
  }
  if (ubah.tambah) {
    if (p.adegan.length + ubah.tambah > POLA_LIMITS.adegan) bad(`Maksimal ${POLA_LIMITS.adegan} adegan`);
    const last = p.adegan[p.adegan.length - 1]!;
    for (let i = 0; i < ubah.tambah; i++) p.adegan.push({ id: `a${p.adegan.length + 1}`, jalan_ketukan: last.jalan_ketukan, diam_ketukan: last.diam_ketukan });
  }
  p = renumber(p);
  p = validatePola(p, 'hasil ubahan');
  if (opts.durasi_sound && polaDetik(p) > opts.durasi_sound + 0.05) peringatan.push(`Pola ${polaDetik(p).toFixed(1)} dtk lebih panjang dari sound (${opts.durasi_sound.toFixed(1)} dtk)`);
  return { pola: p, peringatan };
}

// ------------------------------------------------------------------ dari hasil baca mesin (§33.2)

export interface PolaSemu {
  id: string;
  detik: number;
  ketukan: number;
  adegan: number;
}

/**
 * Pola akhir dari `out/pola.json` (hasil baca mesin, bacaan sistem). Potongan semu tidak memecah
 * adegan, kecuali id-nya diminta lewat `pecah` (jadi dua adegan: yang pertama tanpa diam).
 */
export function polaDariBaca(baca: unknown, opts: { pecah?: string[] } = {}): { pola: Pola; semu: PolaSemu[]; durasi: number | null } {
  if (!isObj(baca) || baca.schema !== 'beatspot-pola-baca/1') return bad('Hasil baca video contoh tidak dikenal; baca ulang video contoh');
  const tempo = baca.tempo;
  const bpm = isObj(tempo) ? tempo.bpm : undefined;
  if (typeof bpm !== 'number' || !Number.isFinite(bpm)) bad('Hasil baca: tempo tidak terbaca');
  const mulai = baca.ketukan_mulai;
  if (!isInt(mulai) || mulai < 0) bad('Hasil baca: ketukan awal tidak sah');
  if (!Array.isArray(baca.adegan) || baca.adegan.length < 1) bad('Hasil baca: tidak ada adegan');
  const semu: PolaSemu[] = [];
  for (const s of Array.isArray(baca.potongan_semu) ? (baca.potongan_semu as unknown[]) : []) {
    if (isObj(s) && typeof s.id === 'string' && /^s\d{1,2}$/.test(s.id) && typeof s.detik === 'number' && isInt(s.ketukan) && isInt(s.adegan)) semu.push({ id: s.id, detik: s.detik, ketukan: s.ketukan, adegan: s.adegan });
  }
  const pecah = new Set(opts.pecah ?? []);
  for (const id of pecah) if (!semu.some((s) => s.id === id)) bad(`Potongan semu ${id} tidak ada di hasil baca`);
  const adegan: PolaAdegan[] = [];
  (baca.adegan as unknown[]).forEach((a, i) => {
    if (!isObj(a) || !isInt(a.ketukan_mulai) || !isInt(a.ketukan_ganti) || !isInt(a.ketukan_akhir)) return bad(`Hasil baca: adegan ${i + 1} tidak lengkap`);
    const m = a.ketukan_mulai as number;
    const g = a.ketukan_ganti as number;
    const e = a.ketukan_akhir as number;
    if (!(m < g && g <= e)) bad(`Hasil baca: urutan ketukan adegan ${i + 1} tidak sah`);
    // Adegan harus bersambung tanpa tumpang tindih atau celah; titik ganti baju bergeser kalau tidak.
    const sebelum = i === 0 ? mulai : ((baca.adegan as { ketukan_akhir: number }[])[i - 1]!).ketukan_akhir;
    if (m !== sebelum) bad(i === 0 ? 'Hasil baca: adegan 1 tidak mulai di ketukan awal' : `Hasil baca: adegan ${i} dan ${i + 1} tidak bersambung`);
    const pecahDi = semu.filter((s) => pecah.has(s.id) && s.adegan === i + 1 && s.ketukan > m && s.ketukan < g).sort((x, y) => x.ketukan - y.ketukan);
    let dari = m;
    for (const s of pecahDi) {
      adegan.push({ id: '', jalan_ketukan: s.ketukan - dari, diam_ketukan: 0 });
      dari = s.ketukan;
    }
    adegan.push({ id: '', jalan_ketukan: g - dari, diam_ketukan: e - g });
  });
  const durasi = isObj(baca.video) && typeof baca.video.durasi === 'number' ? baca.video.durasi : null;
  const pola = validatePola(renumber({ schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: Math.round(bpm * 100) / 100, ketukan_mulai: mulai, adegan }), 'pola dari video contoh');
  return { pola, semu, durasi };
}

/** Ringkas satu pola untuk tampilan: waktu relatif (ketukan) dan detik perkiraan. */
export interface AdeganTampil {
  id: string;
  no: number;
  jalan_ketukan: number;
  diam_ketukan: number;
  ketukan_mulai: number;
  ketukan_ganti: number;
  ketukan_akhir: number;
  detik_ganti: number;
}
export function polaTampil(p: Pola): AdeganTampil[] {
  const spb = 60 / p.bpm;
  let k = 0;
  return p.adegan.map((a, i) => {
    const mulai = k;
    const ganti = k + a.jalan_ketukan;
    k = ganti + a.diam_ketukan;
    return { id: a.id, no: i + 1, jalan_ketukan: a.jalan_ketukan, diam_ketukan: a.diam_ketukan, ketukan_mulai: mulai, ketukan_ganti: ganti, ketukan_akhir: k, detik_ganti: Math.round(ganti * spb * 1000) / 1000 };
  });
}
