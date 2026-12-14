/**
 * Banding hasil baca sistem vs jawaban AI pemeriksa (Beat Spot "ganti baju ikut video contoh",
 * PRD A1–A3, RANCANGAN §2.2–2.4, KONTRAK-ENGINE §33.2).
 *
 * Modul ini murni (tanpa berkas, tanpa jaringan):
 *  - `validatePolaBaca`: hasil mesin (`out/pola.json`) diperiksa sebelum dipakai;
 *  - `validateAiPola`: jawaban AI (`pola-ai/1`) dari sumber yang tidak dipercaya;
 *  - `bandingkanPola`: sistem vs AI per titik. Selisih ≤ 1 ketukan = sepakat (hijau); 2–3 ketukan
 *    atau hanya satu pihak yang menemukan = kuning (tim memilih); AI mati / gagal = abu (alur
 *    tetap jalan dengan hasil sistem);
 *  - `tandaKeAdegan` / `polaAkhir`: pilihan jadi pola akhir (`beatspot-pola/1`).
 */
import { scrubPaths } from './engine.js';
import { StorageError } from './errors.js';
import { type Pola, type PolaAdegan, validatePola } from './pola.js';

function bad(msg: string): never {
  throw new StorageError('EDIT_INVALID', msg);
}
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Nama gambar yang boleh dibuka lewat API, tanpa `.jpg` (alamat tidak boleh memuat titik); berkasnya di `out/pola/<nama>.jpg`. */
export const POLA_GAMBAR_RE = /^(titik_[gfs]\d{1,2}_(sebelum|sesudah)|lembar_\d{2}|lembar_titik|sampul)$/;
export const POLA_BANDING = { toleransi: 1, bedaMaks: 3, ai: { daftar: 40, alasan: 120, catatan: 300 }, ketukanMaks: 800, titikMaks: 80 } as const;

// ------------------------------------------------------------------ hasil baca mesin

export interface BacaGambar {
  sebelum: string;
  sesudah: string;
}
export interface BacaAdegan {
  no: number;
  mulai: number;
  ganti: number;
  akhir: number;
  ketukan_mulai: number;
  ketukan_ganti: number;
  ketukan_akhir: number;
  jalan_ketukan: number;
  diam_ketukan: number;
  dibulatkan: boolean;
}
export interface BacaTitik {
  id: string;
  jenis: 'ganti_baju' | 'ganti_footage';
  detik: number;
  ketukan: number;
  adegan: number;
  beda: number | null;
  gambar: BacaGambar | null;
}
export interface BacaSemu {
  id: string;
  detik: number;
  ketukan: number;
  adegan: number;
  deteksi: string | null;
  gambar: BacaGambar | null;
}
export interface PolaBaca {
  durasi: number | null;
  bpm: number;
  detik_per_ketukan: number;
  ketukan_pertama: number;
  ketukan: number[];
  ketukan_mulai: number;
  ketukan_akhir: number;
  adegan: BacaAdegan[];
  titik: BacaTitik[];
  semu: BacaSemu[];
  diam: { dari: number; sampai: number }[];
  lembar: { file: string; dari: number; sampai: number }[];
  peringatan: string[];
}

/** `pola/titik_g1_sebelum.jpg` → `titik_g1_sebelum` bila namanya sah, kalau tidak null. */
function namaGambar(x: unknown): string | null {
  if (typeof x !== 'string') return null;
  const nama = x.replace(/^pola[\\/]/, '').replace(/\.jpg$/, '');
  return POLA_GAMBAR_RE.test(nama) ? nama : null;
}
function gambarPasang(x: unknown): BacaGambar | null {
  if (!isObj(x)) return null;
  const a = namaGambar(x.sebelum);
  const b = namaGambar(x.sesudah);
  return a && b ? { sebelum: a, sesudah: b } : null;
}

/** Hasil baca mesin (tidak dipercaya sebelum diperiksa): angka hingga, id dan nama gambar sah. */
export function validatePolaBaca(x: unknown): PolaBaca {
  if (!isObj(x) || x.schema !== 'beatspot-pola-baca/1') return bad('Hasil baca video contoh tidak dikenal (schema beatspot-pola-baca/1)');
  const tempo = x.tempo;
  if (!isObj(tempo)) return bad('Hasil baca: tempo tidak ada');
  const bpm = tempo.bpm;
  const spb = tempo.detik_per_ketukan;
  if (!isNum(bpm) || bpm < 40 || bpm > 250) bad('Hasil baca: bpm tidak sah');
  if (!isNum(spb) || (spb as number) <= 0.2 || (spb as number) > 2) bad('Hasil baca: detik_per_ketukan tidak sah');
  if (!Array.isArray(tempo.ketukan) || tempo.ketukan.length < 2 || tempo.ketukan.length > POLA_BANDING.ketukanMaks || !tempo.ketukan.every((k) => isNum(k) && k >= 0)) bad('Hasil baca: daftar ketukan tidak sah');
  const ketukan = (tempo.ketukan as number[]).slice().sort((a, b) => a - b);
  const mulai = x.ketukan_mulai;
  const akhir = x.ketukan_akhir;
  if (!isInt(mulai) || mulai < 0 || !isInt(akhir) || akhir <= mulai) bad('Hasil baca: ketukan_mulai / ketukan_akhir tidak sah');
  if (!Array.isArray(x.adegan) || x.adegan.length < 1 || x.adegan.length > 15) bad('Hasil baca: harus punya 1–15 adegan');
  const adegan = (x.adegan as unknown[]).map((a, i): BacaAdegan => {
    if (!isObj(a)) return bad(`Hasil baca: adegan ${i + 1} tidak sah`);
    const ok = [a.ketukan_mulai, a.ketukan_ganti, a.ketukan_akhir].every(isInt) && [a.mulai, a.ganti, a.akhir].every(isNum);
    if (!ok) return bad(`Hasil baca: adegan ${i + 1} tidak lengkap`);
    const km = a.ketukan_mulai as number;
    const kg = a.ketukan_ganti as number;
    const ka = a.ketukan_akhir as number;
    if (!(km < kg && kg <= ka)) bad(`Hasil baca: urutan ketukan adegan ${i + 1} tidak sah`);
    return { no: i + 1, mulai: a.mulai as number, ganti: a.ganti as number, akhir: a.akhir as number, ketukan_mulai: km, ketukan_ganti: kg, ketukan_akhir: ka, jalan_ketukan: kg - km, diam_ketukan: ka - kg, dibulatkan: a.dibulatkan === true };
  });
  const titik: BacaTitik[] = [];
  for (const t of Array.isArray(x.titik) ? (x.titik as unknown[]).slice(0, POLA_BANDING.titikMaks) : []) {
    if (!isObj(t) || typeof t.id !== 'string' || !/^[gf]\d{1,2}$/.test(t.id) || (t.jenis !== 'ganti_baju' && t.jenis !== 'ganti_footage') || !isNum(t.detik) || !isInt(t.ketukan) || !isInt(t.adegan)) continue;
    titik.push({ id: t.id, jenis: t.jenis, detik: t.detik, ketukan: t.ketukan, adegan: t.adegan, beda: isNum(t.beda) ? t.beda : null, gambar: gambarPasang(t.gambar) });
  }
  const semu: BacaSemu[] = [];
  for (const s of Array.isArray(x.potongan_semu) ? (x.potongan_semu as unknown[]).slice(0, POLA_BANDING.titikMaks) : []) {
    if (!isObj(s) || typeof s.id !== 'string' || !/^s\d{1,2}$/.test(s.id) || !isNum(s.detik) || !isInt(s.ketukan) || !isInt(s.adegan)) continue;
    semu.push({ id: s.id, detik: s.detik, ketukan: s.ketukan, adegan: s.adegan, deteksi: typeof s.deteksi === 'string' ? s.deteksi.slice(0, 20) : null, gambar: gambarPasang(s.gambar) });
  }
  const diam: { dari: number; sampai: number }[] = [];
  for (const d of Array.isArray(x.diam) ? (x.diam as unknown[]).slice(0, 40) : []) if (isObj(d) && isNum(d.dari) && isNum(d.sampai) && d.sampai > d.dari) diam.push({ dari: d.dari, sampai: d.sampai });
  const lembar: PolaBaca['lembar'] = [];
  for (const l of Array.isArray(x.lembar) ? (x.lembar as unknown[]).slice(0, 40) : []) {
    const f = isObj(l) ? namaGambar(l.file) : null;
    if (f && isObj(l) && isNum(l.dari) && isNum(l.sampai)) lembar.push({ file: f, dari: l.dari, sampai: l.sampai });
  }
  const peringatan = (Array.isArray(x.peringatan) ? x.peringatan : []).filter((p): p is string => typeof p === 'string').slice(0, 20).map((p) => scrubPaths(p).slice(0, 200));
  const video = isObj(x.video) ? x.video : {};
  return {
    durasi: isNum(video.durasi) && video.durasi > 0 ? video.durasi : null,
    bpm: bpm as number,
    detik_per_ketukan: spb as number,
    ketukan_pertama: isNum(tempo.ketukan_pertama) ? tempo.ketukan_pertama : ketukan[0]!,
    ketukan,
    ketukan_mulai: mulai,
    ketukan_akhir: akhir,
    adegan,
    titik,
    semu,
    diam,
    lembar,
    peringatan,
  };
}

/** Indeks ketukan terdekat dari detik video (di luar daftar: diperpanjang dengan tempo rata-rata; sebelum ketukan pertama = 0). */
export function ketukanTerdekat(baca: Pick<PolaBaca, 'ketukan' | 'detik_per_ketukan'>, t: number): number {
  const k = baca.ketukan;
  const last = k.length - 1;
  if (t <= k[0]!) return 0;
  if (t >= k[last]!) return last + Math.round((t - k[last]!) / baca.detik_per_ketukan);
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (k[mid]! <= t) lo = mid;
    else hi = mid;
  }
  return t - k[lo]! <= k[hi]! - t ? lo : hi;
}

// ------------------------------------------------------------------ jawaban AI (pola-ai/1)

export interface AiTemuan {
  detik: number;
  alasan: string;
}
export interface AiPola {
  ganti_baju: AiTemuan[];
  ganti_footage: AiTemuan[];
  potongan_semu: AiTemuan[];
  diam: { dari: number; sampai: number }[];
  catatan: string;
  /** Berapa entri rusak / di luar durasi yang dibuang. */
  dibuang: number;
}

/** Teks dari model: tanpa karakter kontrol, tanpa path lokal, dipotong. */
export function bersihkanTeks(x: unknown, maks: number): string {
  if (typeof x !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return scrubPaths(x.replace(/[\u0000-\u001f\u007f]+/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, maks);
}
const angka = (x: unknown): number | null => (isNum(x) ? x : typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x.replace(',', '.'))) ? Number(x.replace(',', '.')) : null);

const KUNCI_AI = ['ganti_baju', 'ganti_footage', 'potongan_semu', 'diam'] as const;

/**
 * Jawaban AI: entri rusak atau di luar durasi dibuang (tidak menggagalkan semuanya). Bukan objek,
 * atau tidak ada satu pun daftar pemeriksaan → EDIT_INVALID (status AI jadi `gagal`).
 */
export function validateAiPola(x: unknown, durasi: number | null): AiPola {
  if (!isObj(x)) return bad('Jawaban AI bukan objek');
  if (!KUNCI_AI.some((k) => Array.isArray(x[k]))) bad('Jawaban AI tidak berisi hasil pemeriksaan (ganti_baju / ganti_footage / potongan_semu / diam)');
  const batas = durasi === null ? 600 : durasi + 0.25;
  let dibuang = 0;
  const temuan = (v: unknown): AiTemuan[] => {
    const out: AiTemuan[] = [];
    const arr = Array.isArray(v) ? v : [];
    for (const e of arr.slice(0, POLA_BANDING.ai.daftar)) {
      const d = isObj(e) ? angka(e.detik) : angka(e);
      if (d === null || d < 0 || d > batas) {
        dibuang++;
        continue;
      }
      out.push({ detik: Math.round(d * 1000) / 1000, alasan: isObj(e) ? bersihkanTeks(e.alasan, POLA_BANDING.ai.alasan) : '' });
    }
    dibuang += Math.max(0, arr.length - POLA_BANDING.ai.daftar);
    return out.sort((a, b) => a.detik - b.detik);
  };
  const diam: AiPola['diam'] = [];
  for (const e of (Array.isArray(x.diam) ? x.diam : []).slice(0, POLA_BANDING.ai.daftar)) {
    const dari = isObj(e) ? angka(e.dari) : null;
    const sampai = isObj(e) ? angka(e.sampai) : null;
    if (dari === null || sampai === null || dari < 0 || sampai <= dari || sampai > batas) dibuang++;
    else diam.push({ dari: Math.round(dari * 1000) / 1000, sampai: Math.round(sampai * 1000) / 1000 });
  }
  return { ganti_baju: temuan(x.ganti_baju), ganti_footage: temuan(x.ganti_footage), potongan_semu: temuan(x.potongan_semu), diam, catatan: bersihkanTeks(x.catatan, POLA_BANDING.ai.catatan), dibuang };
}

/** Bentuk yang aman ditulis ke `pola_app.json` (hasil validateAiPola sudah bersih; dicek lagi saat dibaca). */
export function bacaAiTersimpan(x: unknown, durasi: number | null): AiPola | null {
  try {
    return validateAiPola(x, durasi);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ banding

export type JenisButir = 'ganti_baju' | 'ganti_footage' | 'potongan_semu';
export type StatusButir = 'sepakat' | 'beda_waktu' | 'hanya_sistem' | 'hanya_ai' | 'tanpa_ai';
export type Pihak = 'sistem' | 'ai';
export interface ButirBanding {
  id: string;
  jenis: JenisButir;
  status: StatusButir;
  warna: 'hijau' | 'kuning' | 'abu';
  sistem: { detik: number; k: number } | null;
  ai: { detik: number; k: number; alasan: string } | null;
  /** Pilihan awal. Titik: `sistem` = ikut hasil sistem. Potongan semu: `sistem` = pecah jadi 2 adegan, `ai` = satu adegan. */
  bawaan: Pihak;
  /** Pilihan tim (= bawaan sampai diubah). */
  pilihan: Pihak;
  adegan: number;
  gambar: BacaGambar | null;
}
export interface PolaGabungan {
  /** false = AI tidak memeriksa (mati / gagal / belum selesai): semua butir abu. */
  ai_aktif: boolean;
  butir: ButirBanding[];
  ringkasan: { sepakat: number; perlu_dipilih: number; total_titik_ganti: number };
  /** AI hanya melihat 0..X detik video (gambar bagian akhir tidak terkirim); null = melihat semuanya. */
  terlihat_sampai: number | null;
  teks: string;
}

interface Calon {
  jenis: 'ganti_baju' | 'ganti_footage';
  sIdx: number;
  aIdx: number;
  selisih: number;
}

/**
 * Bandingkan hasil sistem dengan AI (`ai` null = AI tidak memeriksa). Detik AI diubah ke ketukan
 * terdekat memakai ketukan sistem. Per jenis, titik dipasangkan serakah menurut jarak terkecil;
 * satu temuan AI hanya dipakai sekali. `pilihan` = pilihan tim yang sudah ada (id butir → pihak).
 */
export function bandingkanPola(baca: PolaBaca, ai: AiPola | null, opts: { pilihan?: Record<string, Pihak>; toleransi?: number; terlihatSampai?: number | null } = {}): PolaGabungan {
  const batasLihat = typeof opts.terlihatSampai === 'number' && opts.terlihatSampai > 0 ? opts.terlihatSampai : null;
  /** Titik di luar gambar yang dilihat AI: AI tidak pernah menilainya, jadi abu (bukan 'hanya sistem' kuning). */
  const diLuar = (detik: number) => !!ai && batasLihat !== null && detik > batasLihat;
  const tol = opts.toleransi ?? POLA_BANDING.toleransi;
  const bedaMaks = Math.max(tol, POLA_BANDING.bedaMaks);
  const titikById = new Map(baca.titik.map((t) => [t.id, t]));
  // Titik sistem diturunkan dari adegan (ketukan sudah ditarik ke ketukan); titik mesin memberi detik asli, gambar, dan selisih.
  type TitikS = { id: string; jenis: 'ganti_baju' | 'ganti_footage'; detik: number; k: number; adegan: number };
  const sis: TitikS[] = [];
  baca.adegan.forEach((a, i) => {
    if (a.diam_ketukan > 0) sis.push({ id: `g${a.no}`, jenis: 'ganti_baju', detik: titikById.get(`g${a.no}`)?.detik ?? a.ganti, k: a.ketukan_ganti, adegan: a.no });
    if (i < baca.adegan.length - 1) sis.push({ id: `f${a.no}`, jenis: 'ganti_footage', detik: titikById.get(`f${a.no}`)?.detik ?? a.akhir, k: a.ketukan_akhir, adegan: a.no });
  });
  const butir: ButirBanding[] = [];
  const pilih = (id: string, bawaan: Pihak): Pihak => {
    const p = opts.pilihan?.[id];
    return p === 'sistem' || p === 'ai' ? p : bawaan;
  };
  const pakai = (b: Omit<ButirBanding, 'pilihan'>): void => {
    let pilihan = pilih(b.id, b.bawaan);
    // "Ikut AI" tanpa jawaban AI untuk butir ini (AI mati / gagal / di luar gambar yang dilihat) tidak boleh membuang titik sistem.
    if (pilihan === 'ai' && !b.ai && b.sistem && b.jenis !== 'potongan_semu' && b.status !== 'hanya_sistem') pilihan = 'sistem';
    butir.push({ ...b, pilihan });
  };
  const gambarDari = (id: string) => titikById.get(id)?.gambar ?? null;

  const aiK = (list: AiTemuan[]) => list.map((t) => ({ ...t, k: ketukanTerdekat(baca, t.detik) }));
  const aiBaju = aiK(ai?.ganti_baju ?? []);
  const aiFoot = aiK(ai?.ganti_footage ?? []);
  const aiSemu = aiK(ai?.potongan_semu ?? []);

  const pasang = (jenis: 'ganti_baju' | 'ganti_footage', list: { detik: number; alasan: string; k: number }[]) => {
    const s = sis.filter((t) => t.jenis === jenis);
    const calon: Calon[] = [];
    s.forEach((t, sIdx) => list.forEach((a, aIdx) => calon.push({ jenis, sIdx, aIdx, selisih: Math.abs(t.k - a.k) })));
    calon.sort((p, q) => p.selisih - q.selisih || p.sIdx - q.sIdx || p.aIdx - q.aIdx);
    const sPair = new Map<number, number>();
    const aPair = new Set<number>();
    for (const c of calon) {
      if (c.selisih > bedaMaks || sPair.has(c.sIdx) || aPair.has(c.aIdx)) continue;
      sPair.set(c.sIdx, c.aIdx);
      aPair.add(c.aIdx);
    }
    return { s, sPair, aPair };
  };

  const dipakaiAiFoot = new Set<number>();
  for (const jenis of ['ganti_baju', 'ganti_footage'] as const) {
    const list = jenis === 'ganti_baju' ? aiBaju : aiFoot;
    const { s, sPair, aPair } = pasang(jenis, list);
    s.forEach((t, sIdx) => {
      const aIdx = sPair.get(sIdx);
      const a = aIdx === undefined ? null : list[aIdx]!;
      if (aIdx !== undefined && jenis === 'ganti_footage') dipakaiAiFoot.add(aIdx);
      const status: StatusButir = !ai || diLuar(t.detik) ? 'tanpa_ai' : a ? (Math.abs(a.k - t.k) <= tol ? 'sepakat' : 'beda_waktu') : 'hanya_sistem';
      pakai({
        id: t.id,
        jenis,
        status,
        warna: status === 'sepakat' ? 'hijau' : status === 'tanpa_ai' ? 'abu' : 'kuning',
        sistem: { detik: t.detik, k: t.k },
        ai: a ? { detik: a.detik, k: a.k, alasan: a.alasan } : null,
        bawaan: 'sistem',
        adegan: t.adegan,
        gambar: gambarDari(t.id),
      });
    });
    // Temuan AI tanpa pasangan di sistem (potongan semu dicek di bawah untuk ganti_footage).
    if (jenis === 'ganti_baju') {
      list.forEach((a, aIdx) => {
        if (aPair.has(aIdx)) return;
        pakai({ id: `ai-ganti_baju-${aIdx + 1}`, jenis, status: 'hanya_ai', warna: 'kuning', sistem: null, ai: { detik: a.detik, k: a.k, alasan: a.alasan }, bawaan: 'sistem', adegan: adegan_di(baca, a.k), gambar: null });
      });
    } else {
      aPair.forEach((i) => dipakaiAiFoot.add(i));
    }
  }

  // Potongan semu sistem: AI menyebutnya ganti footage → sepakat (pecah); selain itu kuning, bawaan satu adegan (ikut AI).
  for (const sm of baca.semu) {
    let aIdx = -1;
    let terbaik = Infinity;
    aiFoot.forEach((a, i) => {
      const d = Math.abs(a.k - sm.ketukan);
      if (!dipakaiAiFoot.has(i) && d <= tol && d < terbaik) {
        aIdx = i;
        terbaik = d;
      }
    });
    if (aIdx >= 0) {
      dipakaiAiFoot.add(aIdx);
      const a = aiFoot[aIdx]!;
      pakai({ id: sm.id, jenis: 'potongan_semu', status: 'sepakat', warna: 'hijau', sistem: { detik: sm.detik, k: sm.ketukan }, ai: { detik: a.detik, k: a.k, alasan: a.alasan }, bawaan: 'sistem', adegan: sm.adegan, gambar: sm.gambar });
      continue;
    }
    const s = aiSemu.find((a) => Math.abs(a.k - sm.ketukan) <= tol) ?? null;
    pakai({
      id: sm.id,
      jenis: 'potongan_semu',
      status: ai && !diLuar(sm.detik) ? 'hanya_sistem' : 'tanpa_ai',
      warna: ai && !diLuar(sm.detik) ? 'kuning' : 'abu',
      sistem: { detik: sm.detik, k: sm.ketukan },
      ai: s ? { detik: s.detik, k: s.k, alasan: s.alasan } : null,
      bawaan: 'ai',
      adegan: sm.adegan,
      gambar: sm.gambar,
    });
  }
  // Ganti footage temuan AI yang tidak dipakai di mana pun.
  aiFoot.forEach((a, aIdx) => {
    if (dipakaiAiFoot.has(aIdx)) return;
    pakai({ id: `ai-ganti_footage-${aIdx + 1}`, jenis: 'ganti_footage', status: 'hanya_ai', warna: 'kuning', sistem: null, ai: { detik: a.detik, k: a.k, alasan: a.alasan }, bawaan: 'sistem', adegan: adegan_di(baca, a.k), gambar: null });
  });

  const urut = (b: ButirBanding) => (b.sistem?.detik ?? b.ai?.detik ?? 0) * 1000 + (b.jenis === 'ganti_baju' ? 0 : b.jenis === 'ganti_footage' ? 1 : 2);
  butir.sort((p, q) => urut(p) - urut(q));
  const ganti = butir.filter((b) => b.jenis === 'ganti_baju' && b.sistem);
  const ringkasan = { sepakat: ganti.filter((b) => b.status === 'sepakat').length, perlu_dipilih: butir.filter((b) => b.warna === 'kuning').length, total_titik_ganti: ganti.length };
  const lihat = ai && batasLihat !== null ? ` · AI hanya memeriksa 0–${Math.round(batasLihat * 10) / 10} dtk` : '';
  const teks = !ai
    ? 'AI tidak memeriksa; memakai hasil sistem'
    : `${teksSepakat(ringkasan.sepakat, ringkasan.total_titik_ganti)}${teksPerlu(ringkasan.perlu_dipilih, butir.filter((b) => b.warna === 'kuning' && b.jenis === 'ganti_baju').length)}${lihat}`;
  return { ai_aktif: !!ai, butir, ringkasan, terlihat_sampai: ai ? batasLihat : null, teks };
}

/** Kalimat kartu "Dicek AI": jelas kapan semua titik ganti baju sepakat dan yang perlu dipilih adalah butir lain. */
function teksSepakat(sepakat: number, total: number): string {
  return sepakat === total ? `Sepakat di ${total} titik ganti baju` : `Sepakat di ${sepakat} dari ${total} titik ganti baju`;
}
function teksPerlu(perlu: number, kuningGanti: number): string {
  if (perlu <= 0) return '';
  return kuningGanti === 0 ? ` · ${perlu} potongan lain perlu dipilih` : ` · ${perlu} perlu dipilih`;
}

/** Adegan (1-berbasis) tempat ketukan k jatuh, untuk teks kartu. */
function adegan_di(baca: PolaBaca, k: number): number {
  const i = baca.adegan.findIndex((a) => k >= a.ketukan_mulai && k < a.ketukan_akhir);
  return i >= 0 ? i + 1 : k < baca.ketukan_mulai ? 1 : baca.adegan.length;
}

// ------------------------------------------------------------------ tanda → adegan → pola akhir

export interface TandaK {
  id: string;
  jenis: 'ganti' | 'batas';
  k: number;
}

/**
 * Daftar tanda di garis ketukan → adegan (RANCANGAN §2.2). Dua `batas` berurutan = adegan dengan
 * diam 0. Dua `ganti` berurutan tanpa `batas` = tidak sah. Jalan / diam (yang bukan 0) < 1 = tidak sah.
 */
export function tandaKeAdegan(tanda: TandaK[], mulai: number, akhir: number): Pick<PolaAdegan, 'jalan_ketukan' | 'diam_ketukan'>[] {
  const urut = tanda.slice().sort((a, b) => a.k - b.k || (a.jenis === b.jenis ? 0 : a.jenis === 'batas' ? -1 : 1));
  const out: Pick<PolaAdegan, 'jalan_ketukan' | 'diam_ketukan'>[] = [];
  let cur = mulai;
  let ganti: number | null = null;
  const tutup = (jalan: number, diam: number) => {
    const no = out.length + 1;
    if (jalan < 1) bad(`Adegan ${no} terlalu pendek`);
    if (diam < 0 || (diam > 0 && diam < 1)) bad(`Adegan ${no} terlalu pendek`);
    out.push({ jalan_ketukan: jalan, diam_ketukan: diam });
  };
  for (const t of urut) {
    if (t.k <= mulai || t.k >= akhir) continue; // di luar video: tidak dipakai
    if (t.jenis === 'ganti') {
      if (ganti !== null) bad('Dua titik ganti baju tanpa ganti footage di antaranya, pilih salah satu');
      ganti = t.k;
    } else {
      if (ganti !== null) tutup(ganti - cur, t.k - ganti);
      else tutup(t.k - cur, 0);
      ganti = null;
      cur = t.k;
    }
  }
  if (ganti !== null) tutup(ganti - cur, akhir - ganti);
  else if (akhir - cur >= 1) tutup(akhir - cur, 0);
  else if (out.length === 0) bad('Pola kosong');
  return out;
}

/** Tanda dari butir menurut pilihan tim. Potongan semu: `sistem` = pecah, `ai` = satu adegan. */
export function tandaDariGabungan(g: PolaGabungan): TandaK[] {
  const out: TandaK[] = [];
  for (const b of g.butir) {
    if (b.jenis === 'potongan_semu') {
      if (b.pilihan === 'sistem' && b.sistem) out.push({ id: b.id, jenis: 'batas', k: b.sistem.k });
      continue;
    }
    const p = b.pilihan === 'ai' ? b.ai : b.sistem;
    if (p) out.push({ id: b.id, jenis: b.jenis === 'ganti_baju' ? 'ganti' : 'batas', k: p.k });
  }
  return out;
}

export interface PolaAkhir {
  pola: Pola | null;
  masalah: string[];
  peringatan: string[];
}
/** Pola akhir dari hasil baca + pilihan tim. Tidak melempar: pola tidak sah → `pola: null` + masalah (tombol lanjut mati). */
export function polaAkhir(baca: PolaBaca, g: PolaGabungan): PolaAkhir {
  const peringatan: string[] = [];
  const tanda = tandaDariGabungan(g);
  const luar = tanda.filter((t) => t.k <= baca.ketukan_mulai || t.k >= baca.ketukan_akhir);
  if (luar.length) peringatan.push('Ada titik di luar video yang diabaikan');
  try {
    const adegan = tandaKeAdegan(tanda, baca.ketukan_mulai, baca.ketukan_akhir).map((a, i) => ({ id: `a${i + 1}`, ...a }));
    const pola = validatePola({ schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: Math.round(baca.bpm * 100) / 100, ketukan_mulai: baca.ketukan_mulai, adegan }, 'pola dari video contoh');
    return { pola, masalah: [], peringatan };
  } catch (e) {
    return { pola: null, masalah: [e instanceof Error ? e.message : String(e)], peringatan };
  }
}
