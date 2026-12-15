/**
 * Pilihan tim + hasil AI pemeriksa untuk satu job `pola` (RANCANGAN §2.5): `<job pola>/pola_app.json`
 * (`pola-app/1`). Tidak pernah berisi kunci API, path lokal, atau isi permintaan AI.
 *
 * `readPolaView` menggabungkan hasil baca mesin (`out/pola.json`), jawaban AI, dan pilihan tim jadi
 * satu tampilan: butir banding (hijau / kuning / abu), adegan, dan pola akhir `beatspot-pola/1`.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type EngineStatus, engineJobDir, isJobId, readEngineStatus, scrubPaths } from './engine.js';
import { StorageError } from './errors.js';
import { isSafeId } from './ids.js';
import { writeJsonAtomic } from './jsonStore.js';
import { type AdeganTampil, type Pola, type PolaUbah, polaTampil, terapkanUbah, validateUbah } from './pola.js';
import { type AiPola, type ButirBanding, type Pihak, type PolaBaca, type PolaGabungan, POLA_GAMBAR_RE, bacaAiTersimpan, bandingkanPola, bersihkanTeks, polaAkhir, validatePolaBaca } from './polaBanding.js';
import { type Workspace, readProject } from './workspace.js';

/** Periksa ulang dengan AI: paling banyak 2 kali sesudah pemeriksaan pertama (biaya). */
export const POLA_AI_ULANG_MAKS = 2;
export const POLA_AI_STATUS = ['menunggu', 'memeriksa', 'selesai', 'gagal', 'mati'] as const;
export type PolaAiStatus = (typeof POLA_AI_STATUS)[number];

export interface PolaAppAi {
  status: PolaAiStatus;
  alasan: string | null;
  provider: string | null;
  model: string | null;
  biaya_usd: number;
  /** Berapa kali AI sudah dipanggil untuk job ini (pemeriksaan pertama = 1). */
  percobaan: number;
  mulai_at: number | null;
  selesai_at: number | null;
  /** Gambar kecil yang tidak muat dikirim (batas jumlah / ukuran) pada pemeriksaan terakhir. */
  gambar_dibuang: number;
  /** AI hanya melihat 0..X detik video pada pemeriksaan terakhir (null = melihat semuanya). */
  terlihat_sampai: number | null;
}
export interface PolaApp {
  schema: 'pola-app/1';
  revisi: number;
  ai: PolaAppAi;
  ai_jawaban: AiPola | null;
  /** id butir → pihak yang dipilih tim. */
  pilihan: Record<string, Pihak>;
  /** Geser tanda pola akhir ±1 ketukan (id g<n> / f<n>). */
  geser: Record<string, -1 | 0 | 1>;
  hapus: string[];
  tambah: number;
}

const baru = (): PolaApp => ({
  schema: 'pola-app/1',
  revisi: 0,
  ai: { status: 'menunggu', alasan: null, provider: null, model: null, biaya_usd: 0, percobaan: 0, mulai_at: null, selesai_at: null, gambar_dibuang: 0, terlihat_sampai: null },
  ai_jawaban: null,
  pilihan: {},
  geser: {},
  hapus: [],
  tambah: 0,
});

const berkas = (ws: Workspace, projectId: string, jobId: string) => path.join(engineJobDir(ws, projectId, jobId), 'pola_app.json');
async function bacaJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Berkas dari disk tidak dipercaya begitu saja: setiap field dipulihkan ke bentuk sah. */
function pulihkan(x: unknown, durasi: number | null): PolaApp {
  const p = baru();
  if (!isObj(x) || x.schema !== 'pola-app/1') return p;
  p.revisi = Number.isSafeInteger(x.revisi) && (x.revisi as number) >= 0 ? (x.revisi as number) : 0;
  if (isObj(x.ai)) {
    const a = x.ai;
    if (POLA_AI_STATUS.includes(a.status as PolaAiStatus)) p.ai.status = a.status as PolaAiStatus;
    p.ai.alasan = typeof a.alasan === 'string' ? bersihkanTeks(a.alasan, 300) : null;
    p.ai.provider = typeof a.provider === 'string' ? a.provider.slice(0, 40) : null;
    p.ai.model = typeof a.model === 'string' ? a.model.slice(0, 100) : null;
    p.ai.biaya_usd = typeof a.biaya_usd === 'number' && Number.isFinite(a.biaya_usd) && a.biaya_usd >= 0 ? a.biaya_usd : 0;
    p.ai.percobaan = Number.isSafeInteger(a.percobaan) && (a.percobaan as number) >= 0 ? (a.percobaan as number) : 0;
    p.ai.mulai_at = typeof a.mulai_at === 'number' ? a.mulai_at : null;
    p.ai.selesai_at = typeof a.selesai_at === 'number' ? a.selesai_at : null;
    p.ai.gambar_dibuang = Number.isSafeInteger(a.gambar_dibuang) && (a.gambar_dibuang as number) >= 0 && (a.gambar_dibuang as number) <= 100 ? (a.gambar_dibuang as number) : 0;
    p.ai.terlihat_sampai = typeof a.terlihat_sampai === 'number' && Number.isFinite(a.terlihat_sampai) && a.terlihat_sampai > 0 && a.terlihat_sampai <= 7200 ? a.terlihat_sampai : null;
  }
  p.ai_jawaban = x.ai_jawaban ? bacaAiTersimpan(x.ai_jawaban, durasi) : null;
  if (isObj(x.pilihan)) for (const [k, v] of Object.entries(x.pilihan).slice(0, 200)) if (/^(?:[gfs]\d{1,2}|ai-(?:ganti_baju|ganti_footage)-\d{1,2})$/.test(k) && (v === 'sistem' || v === 'ai')) p.pilihan[k] = v;
  if (isObj(x.geser)) for (const [k, v] of Object.entries(x.geser).slice(0, 64)) if (/^[gf]\d{1,2}$/.test(k) && (v === -1 || v === 0 || v === 1)) p.geser[k] = v;
  if (Array.isArray(x.hapus)) p.hapus = x.hapus.filter((h): h is string => typeof h === 'string' && /^a\d{1,2}$/.test(h)).slice(0, 15);
  p.tambah = Number.isSafeInteger(x.tambah) && (x.tambah as number) >= 0 && (x.tambah as number) <= 5 ? (x.tambah as number) : 0;
  return p;
}

export async function readPolaApp(ws: Workspace, projectId: string, jobId: string, durasi: number | null = null): Promise<PolaApp> {
  return pulihkan(await bacaJson<unknown>(berkas(ws, projectId, jobId)), durasi);
}

/**
 * Serial per job: rute dan pemeriksa AI sama-sama menulis berkas ini.
 * `revisi` = nomor pilihan TIM (dipakai untuk mendeteksi pilihan yang bentrok antar orang): hanya naik bila
 * `naikRevisi` (pilihPola). Perubahan status AI (mulai memeriksa, selesai, gagal) tidak menaikkannya, supaya
 * klik tim saat AI memeriksa tidak ditolak seolah-olah diubah orang lain.
 */
const chains = new Map<string, Promise<unknown>>();
export async function updatePolaApp(ws: Workspace, projectId: string, jobId: string, fn: (s: PolaApp) => void | Promise<void>, durasi: number | null = null, naikRevisi = false): Promise<PolaApp> {
  const k = `${ws.root}|${projectId}/${jobId}`;
  const run = (chains.get(k) ?? Promise.resolve()).then(async () => {
    const s = await readPolaApp(ws, projectId, jobId, durasi);
    await fn(s);
    if (naikRevisi) s.revisi += 1;
    await writeJsonAtomic(berkas(ws, projectId, jobId), s);
    return s;
  });
  chains.set(k, run.catch(() => undefined));
  return run;
}

// ------------------------------------------------------------------ tampilan

export interface PolaAdeganView extends AdeganTampil {
  /** Pasangan gambar sebelum/sesudah titik ganti baju adegan ini (nama untuk rute gambar). */
  gambar: { sebelum: string; sesudah: string } | null;
}
export interface PolaView {
  job: EngineStatus;
  baca: {
    durasi: number | null;
    bpm: number;
    ketukan_pertama: number;
    jumlah_adegan: number;
    /** Titik ganti baju hasil baca (adegan terakhir tanpa diam tidak punya titik): bukan sama dengan jumlah adegan. */
    jumlah_ganti_baju: number;
    ketukan_mulai: number;
    ketukan_akhir: number;
    peringatan: string[];
    lembar: string[];
    sampul: boolean;
    diam: { dari: number; sampai: number }[];
  } | null;
  /**
   * `sisa_periksa` = berapa kali AI masih boleh dipanggil untuk job ini (pemeriksaan pertama + 2 ulang = 3 jatah).
   * `sisa_ulang` = berapa kali tombol "Periksa ulang" masih boleh dipakai (0–2); sebelum ada pemeriksaan apa pun tetap 2.
   */
  ai: PolaAppAi & { sisa_periksa: number; sisa_ulang: number; pesan: string | null };
  gabungan: PolaGabungan | null;
  adegan: PolaAdeganView[];
  pola_akhir: Pola | null;
  sah: boolean;
  masalah: string[];
  peringatan: string[];
  revisi: number;
  /** Pilihan tim yang tersimpan (dipakai halaman supaya geser / hapus / tambah / butir yang sudah dipilih tidak hilang saat dimuat ulang). */
  tim: { pilihan: Record<string, Pihak>; geser: Record<string, -1 | 0 | 1>; hapus: string[]; tambah: number };
}

/** Ubahan tim (geser / hapus / tambah) pada pola akhir hasil pilihan. */
export function ubahDariApp(app: Pick<PolaApp, 'geser' | 'hapus' | 'tambah'>): PolaUbah {
  const geser = Object.entries(app.geser)
    .filter(([, v]) => v !== 0)
    .map(([id, delta]) => ({ id, delta: delta as -1 | 1 }));
  return validateUbah({ ...(geser.length ? { geser } : {}), ...(app.hapus.length ? { hapus: app.hapus } : {}), ...(app.tambah ? { tambah: app.tambah } : {}) });
}

/** Hitung gabungan + pola akhir dari hasil baca, jawaban AI dan pilihan. Tidak melempar untuk pilihan tidak sah. */
export function hitungPola(baca: PolaBaca, app: PolaApp, opts: { durasiSound?: number | null } = {}): { gabungan: PolaGabungan; pola: Pola | null; masalah: string[]; peringatan: string[] } {
  // Jawaban AI yang sah dan sudah dibayar tetap dipakai walau periksa ulang gagal / AI dimatikan sesudahnya.
  const ai = app.ai_jawaban;
  const gabungan = bandingkanPola(baca, ai, { pilihan: app.pilihan, terlihatSampai: app.ai.terlihat_sampai });
  const dasar = polaAkhir(baca, gabungan);
  if (!dasar.pola) return { gabungan, pola: null, masalah: dasar.masalah, peringatan: dasar.peringatan };
  try {
    const ubah = ubahDariApp(app);
    const r = terapkanUbah(dasar.pola, ubah, { durasi_sound: opts.durasiSound ?? baca.durasi });
    return { gabungan, pola: r.pola, masalah: [], peringatan: [...dasar.peringatan, ...r.peringatan] };
  } catch (e) {
    return { gabungan, pola: null, masalah: [e instanceof Error ? e.message : String(e)], peringatan: dasar.peringatan };
  }
}

/** Hasil baca job `pola` yang SELESAI (status siap). Bukan job pola / belum siap → galat Indonesia. */
export async function readPolaBaca(ws: Workspace, projectId: string, jobId: string): Promise<{ status: EngineStatus; baca: PolaBaca | null }> {
  if (!isSafeId(projectId) || !isJobId(jobId)) throw new StorageError('NOT_FOUND', 'Job pembacaan video contoh tidak ditemukan');
  await readProject(ws, projectId);
  const status = await readEngineStatus(ws, projectId, jobId).catch(() => {
    throw new StorageError('NOT_FOUND', 'Job pembacaan video contoh tidak ditemukan', { job_id: jobId });
  });
  if (status.mode !== 'pola') throw new StorageError('EDIT_INVALID', 'Job ini bukan pembacaan video contoh (mode pola)');
  if (status.state !== 'siap') return { status, baca: null };
  const raw = await bacaJson<unknown>(path.join(engineJobDir(ws, projectId, jobId), 'out', 'pola.json'));
  if (!raw) throw new StorageError('PRECONDITION', 'Hasil baca video contoh (pola.json) tidak ada');
  return { status, baca: validatePolaBaca(raw) };
}

export async function readPolaView(ws: Workspace, projectId: string, jobId: string): Promise<PolaView> {
  const { status, baca } = await readPolaBaca(ws, projectId, jobId);
  const app = await readPolaApp(ws, projectId, jobId, baca?.durasi ?? null);
  const sisa = Math.max(0, 1 + POLA_AI_ULANG_MAKS - app.ai.percobaan);
  const sisaUlang = Math.min(POLA_AI_ULANG_MAKS, sisa);
  const lihat = app.ai.terlihat_sampai === null ? null : `AI hanya memeriksa 0–${Math.round(app.ai.terlihat_sampai * 10) / 10} dtk; bagian sesudahnya tidak dilihat AI`;
  const ai = {
    ...app.ai,
    sisa_periksa: app.ai.status === 'memeriksa' ? 0 : sisa,
    sisa_ulang: app.ai.status === 'memeriksa' ? 0 : sisaUlang,
    pesan:
      app.ai.status === 'memeriksa' ? 'AI sedang memeriksa' : app.ai.status === 'selesai' ? lihat : app.ai.status === 'menunggu' ? null : app.ai_jawaban ? `Periksa ulang AI gagal${app.ai.alasan ? `: ${app.ai.alasan}` : ''}; memakai jawaban AI sebelumnya` : `AI tidak memeriksa${app.ai.alasan ? `: ${app.ai.alasan}` : ''}`,
  };
  const tim = { pilihan: { ...app.pilihan }, geser: { ...app.geser }, hapus: [...app.hapus], tambah: app.tambah };
  if (!baca) return { job: { ...status, alasan: status.alasan ? scrubPaths(status.alasan) : null }, baca: null, ai, gabungan: null, adegan: [], pola_akhir: null, sah: false, masalah: [], peringatan: [], revisi: app.revisi, tim };
  const h = hitungPola(baca, app);
  const gambarBaju = new Map(h.gabungan.butir.filter((b) => b.jenis === 'ganti_baju' && b.gambar).map((b) => [b.adegan, b.gambar!]));
  const adegan: PolaAdeganView[] = h.pola ? polaTampil(h.pola).map((a) => ({ ...a, gambar: null })) : [];
  // Gambar ganti baju: hanya tersedia untuk adegan pola akhir yang berasal dari adegan hasil baca (sebelum hapus / tambah / pecah).
  if (h.pola && h.pola.adegan.length === baca.adegan.length && !app.hapus.length && !app.tambah) adegan.forEach((a) => (a.gambar = gambarBaju.get(a.no) ?? null));
  const sampul = await fsp.stat(path.join(engineJobDir(ws, projectId, jobId), 'out', 'pola', 'sampul.jpg')).then((s) => s.isFile(), () => false);
  return {
    job: status,
    baca: { durasi: baca.durasi, bpm: baca.bpm, ketukan_pertama: baca.ketukan_pertama, jumlah_adegan: baca.adegan.length, jumlah_ganti_baju: baca.titik.filter((t) => t.jenis === 'ganti_baju').length, ketukan_mulai: baca.ketukan_mulai, ketukan_akhir: baca.ketukan_akhir, peringatan: baca.peringatan, lembar: baca.lembar.map((l) => l.file), sampul, diam: baca.diam },
    ai,
    gabungan: h.gabungan,
    adegan,
    pola_akhir: h.pola,
    sah: h.pola !== null,
    masalah: h.masalah,
    peringatan: h.peringatan,
    revisi: app.revisi,
    tim,
  };
}

export interface PolaPilih {
  pilihan?: Record<string, Pihak>;
  geser?: Record<string, -1 | 0 | 1>;
  hapus?: string[];
  tambah?: number;
  expected_revisi: number;
}

/** Simpan pilihan tim. Revisi beda → CONFLICT; hasil yang tidak sah → EDIT_INVALID (tidak ada yang tersimpan). */
export async function pilihPola(ws: Workspace, projectId: string, jobId: string, input: PolaPilih): Promise<PolaView> {
  const { baca } = await readPolaBaca(ws, projectId, jobId);
  if (!baca) throw new StorageError('PRECONDITION', 'Pembacaan video contoh belum selesai');
  await updatePolaApp(
    ws,
    projectId,
    jobId,
    (s) => {
      if (input.expected_revisi !== s.revisi) throw new StorageError('CONFLICT', 'Pilihan sudah diubah orang lain; muat ulang dulu', { revisi: s.revisi });
      const next: PolaApp = { ...s, pilihan: { ...s.pilihan, ...(input.pilihan ?? {}) }, geser: { ...s.geser, ...(input.geser ?? {}) }, hapus: input.hapus ?? s.hapus, tambah: input.tambah ?? s.tambah };
      const ada = new Map(bandingkanPola(baca, s.ai_jawaban, { terlihatSampai: s.ai.terlihat_sampai }).butir.map((b) => [b.id, b]));
      for (const [id, pihak] of Object.entries(input.pilihan ?? {})) {
        const b = ada.get(id);
        if (!b) throw new StorageError('EDIT_INVALID', `Butir ${id} tidak ada`);
        // "Ikut AI" hanya untuk butir yang AI-nya punya jawaban; kecuali "hanya sistem" (AI tidak menemukannya = dibuang) dan potongan semu (satu adegan).
        if (pihak === 'ai' && !b.ai && b.status !== 'hanya_sistem' && b.jenis !== 'potongan_semu') throw new StorageError('EDIT_INVALID', `Butir ${id} tidak punya jawaban AI, pilih hasil sistem`);
      }
      const h = hitungPola(baca, next);
      if (!h.pola) throw new StorageError('EDIT_INVALID', h.masalah[0] ?? 'Pilihan ini membuat pola tidak sah');
      s.pilihan = next.pilihan;
      s.geser = Object.fromEntries(Object.entries(next.geser).filter(([, v]) => v !== 0)) as PolaApp['geser'];
      s.hapus = next.hapus;
      s.tambah = next.tambah;
    },
    baca.durasi,
    true,
  );
  return readPolaView(ws, projectId, jobId);
}

export { POLA_GAMBAR_RE };
export type { ButirBanding };

/** Berkas gambar job pola (nama dibatasi daftar yang diizinkan; realpath harus di dalam `out/pola/`). */
export async function polaGambarFile(ws: Workspace, projectId: string, jobId: string, nama: string): Promise<string> {
  nama = nama.replace(/\.jpg$/, '');
  if (!isSafeId(projectId) || !isJobId(jobId) || !POLA_GAMBAR_RE.test(nama)) throw new StorageError('NOT_FOUND', 'Gambar tidak ditemukan');
  await readProject(ws, projectId);
  const dir = await fsp.realpath(path.join(engineJobDir(ws, projectId, jobId), 'out', 'pola')).catch(() => null);
  if (!dir) throw new StorageError('NOT_FOUND', 'Gambar tidak ditemukan');
  const file = await fsp.realpath(path.join(dir, `${nama}.jpg`)).catch(() => null);
  if (!file || path.dirname(file) !== dir) throw new StorageError('NOT_FOUND', 'Gambar tidak ditemukan');
  return file;
}
