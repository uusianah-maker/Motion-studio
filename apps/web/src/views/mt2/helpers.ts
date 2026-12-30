/**
 * Motion Transfer v2: pure helpers of the wizard (no React, no network) so they can be tested alone.
 * Everything the owner reads is everyday Indonesian.
 */
import { MT2_DURASI_MAX, MT2_DURASI_MIN, MT2_MAKS_VARIASI, MT2_LANGKAH, warnaSkor } from '../../../../../packages/core/dist/storage/mt2.js';
import { potonganUsang } from '../../../../../packages/core/dist/storage/mt2.js';
import type { EditOp, Track } from '../../api';
import type { JenisLokasi, Mt2GambarAdegan, Mt2Langkah, Mt2Lokasi, Mt2MesinStatus, Mt2Perkiraan, Mt2Potongan, Mt2ProyekView, Mt2StatusLangkah, Mt2Tugas, Mt2Variasi, Mt2VariasiInput } from '../../mt2Api';

export { warnaSkor, MT2_MAKS_VARIASI, MT2_LANGKAH };

// ------------------------------------------------------------------ rupiah + estimate text

/** 39000 → "Rp 39.000" (dot as thousands separator, no decimals). */
export function rupiah(n: number): string {
  const r = Math.round(Math.abs(n));
  const s = String(r).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '-' : ''}Rp ${s}`;
}

/** "6 variasi × 5 adegan = 30 gambar · ± Rp 39.000" (price unknown → says so). */
export function teksPerkiraan(p: Pick<Mt2Perkiraan, 'rincian' | 'biaya'>): string {
  return p.biaya === null ? `${p.rincian} · harga belum diisi` : `${p.rincian} · ± ${rupiah(p.biaya)}`;
}

/** "Biaya hari ini Rp 12.000 dari batas Rp 300.000" / "... (tanpa batas)". */
/** "Batas sekali jalan Rp 50.000" / "(tanpa batas sekali jalan)". */
export const teksBatasPermintaan = (b: number | null): string => (b === null ? 'tanpa batas sekali jalan' : `batas sekali jalan ${rupiah(b)}`);

export function teksHariIni(h: { terpakai: number; batas: number | null }): string {
  return h.batas === null ? `Biaya hari ini ${rupiah(h.terpakai)} (tanpa batas harian)` : `Biaya hari ini ${rupiah(h.terpakai)} dari batas ${rupiah(h.batas)}`;
}

export const perkiraanKedaluwarsa = (p: Pick<Mt2Perkiraan, 'berlaku_sampai'>, now = Date.now()): boolean => p.berlaku_sampai <= now;

/** May the owner press "Setuju"? Needs something to make, inside the cap, and not expired. */
export function bolehSetuju(p: Mt2Perkiraan | null, now = Date.now()): { ok: boolean; alasan: string | null } {
  if (!p) return { ok: false, alasan: null };
  if (p.jumlah <= 0) return { ok: false, alasan: 'Tidak ada yang perlu dibuat.' };
  if (p.biaya === null) return { ok: false, alasan: 'Harga per item belum diisi, jadi biaya belum bisa diperkirakan. Isi harganya di Kunci API dulu.' };
  if (p.batas_permintaan !== null && p.biaya > p.batas_permintaan) return { ok: false, alasan: `Melewati batas sekali jalan (${rupiah(p.batas_permintaan)}). Kurangi jumlahnya atau naikkan batas di Kunci API.` };
  if (!p.dalam_batas) return { ok: false, alasan: 'Melewati batas biaya harian, server akan menolak. Naikkan batas di Kunci API atau kurangi jumlahnya.' };
  if (perkiraanKedaluwarsa(p, now)) return { ok: false, alasan: 'Perkiraan sudah kedaluwarsa, hitung ulang.' };
  return { ok: true, alasan: null };
}

// ------------------------------------------------------------------ wizard steps

/** The four steps the team sees (owner 30 Des); the server still keeps eight statuses underneath. */
export const LANGKAH_TIM: { nomor: number; nama: string; dari: Mt2Langkah[] }[] = [
  { nomor: 1, nama: 'Video contoh', dari: ['video'] },
  { nomor: 2, nama: 'Bahan', dari: ['karakter', 'lokasi', 'produk'] },
  { nomor: 3, nama: 'Generate gambar', dari: ['adegan'] },
  { nomor: 4, nama: 'Generate video', dari: ['gerak', 'gabung'] },
];
/** Screens opened from step 2 / the header, outside the four steps. */
export const LAYAR = { karakter: 5, lokasi: 6, kunci: 9 } as const;

/** One mark for a step made of several statuses: the most urgent one; done only when all are done. */
export function statusLangkahTim(langkah: Mt2ProyekView['langkah'] | undefined, dari: Mt2Langkah[]): Mt2StatusLangkah {
  const s = dari.map((k) => langkah?.[k] ?? 'belum');
  for (const x of ['berjalan', 'gagal', 'perlu_dicek'] as const) if (s.includes(x)) return x;
  return s.every((x) => x === 'selesai') ? 'selesai' : s.includes('selesai') ? 'perlu_dicek' : 'belum';
}

/** Does "Lanjut" still have to mix the products into videos? (a product, the chosen person or a chosen place no video uses yet) */
export function perluSusun(p: Pick<Mt2ProyekView, 'inti' | 'produk' | 'variasi'>): boolean {
  if (!p.variasi.some((v) => v.aktif)) return true;
  const milik = p.variasi.filter((v) => v.karakter_id === p.inti.karakter_id);
  const dipakai = new Set(milik.flatMap((v) => [v.atasan_id, v.bawahan_id, v.lain_id]));
  if (!p.inti.lokasi_ids.every((l) => milik.some((v) => v.lokasi_id === l))) return true;
  if (milik.some((v) => v.asal === 'mesin' && v.aktif && !p.inti.lokasi_ids.includes(v.lokasi_id))) return true;
  return p.produk.some((x) => x.gambar.status === 'siap' && !dipakai.has(x.produk_id)) && jumlahAktif(p.variasi) < MT2_MAKS_VARIASI;
}

/** What the step list shows next to a step: the number, or a mark for its state. */
export function tandaLangkah(status: Mt2StatusLangkah | undefined, nomor: number): { tanda: string; kelas: string; teks: string } {
  switch (status) {
    case 'selesai':
      return { tanda: '✓', kelas: 'done', teks: 'selesai' };
    case 'berjalan':
      return { tanda: '⏳', kelas: 'run', teks: 'sedang berjalan' };
    case 'perlu_dicek':
      return { tanda: '!', kelas: 'check', teks: 'perlu dicek' };
    case 'gagal':
      return { tanda: '✕', kelas: 'fail', teks: 'gagal' };
    default:
      return { tanda: String(nomor), kelas: '', teks: 'belum' };
  }
}

export const langkahDari = (nomor: number): Mt2Langkah | null => MT2_LANGKAH[nomor - 1] ?? null;

// ------------------------------------------------------------------ engine pills (header)

export function pilMesin(m: Mt2MesinStatus | null): { id: string; teks: string; ok: boolean; rusak: boolean }[] {
  const x: Partial<Mt2MesinStatus> & Omit<Mt2MesinStatus, 'biaya_hari_ini' | 'bermasalah'> = m ?? { gpt_image: false, nano_9router: false, nano_banana: false, omni: false, motion_control: false, penilai: false };
  const baris: [string, string, boolean][] = [
    ['gpt_image', 'GPT Image', x.gpt_image],
    ['nano_9router', 'Nano Banana 3', x.nano_9router],
    ['motion_control', 'Motion Control', x.motion_control],
    ['penilai', 'Penilai mutu', x.penilai],
  ];
  return baris.map(([id, nama, ok]) => {
    const rusak = !ok && !!x.bermasalah?.some((b) => b === id);
    return { id, teks: ok ? `● ${nama} tersambung` : rusak ? `✕ ${nama} bermasalah, cek kunci` : `○ ${nama} belum tersambung`, ok, rusak };
  });
}

// ------------------------------------------------------------------ variations (max 12)

export const jumlahAktif = (v: Mt2Variasi[]): number => v.filter((x) => x.aktif).length;
export const keInput = (v: Mt2Variasi): Mt2VariasiInput => ({ variasi_id: v.variasi_id, karakter_id: v.karakter_id, atasan_id: v.atasan_id, bawahan_id: v.bawahan_id, lain_id: v.lain_id, lokasi_id: v.lokasi_id, aktif: v.aktif });

/** Tick / untick one variation. Ticking a 13th one is refused with a friendly reason. */
export function aturAktif(variasi: Mt2Variasi[], id: string, aktif: boolean): { ok: boolean; masuk: Mt2VariasiInput[]; pesan: string | null } {
  const masuk = variasi.map((v) => ({ ...keInput(v), aktif: v.variasi_id === id ? aktif : v.aktif }));
  if (aktif && masuk.filter((v) => v.aktif).length > MT2_MAKS_VARIASI) return { ok: false, masuk: variasi.map(keInput), pesan: `Paling banyak ${MT2_MAKS_VARIASI} video sekali jalan. Hilangkan centang yang lain dulu.` };
  return { ok: true, masuk, pesan: null };
}

/** Add one hand-made combination (always ticked unless the limit is reached). */
export function tambahKombinasi(variasi: Mt2Variasi[], baru: Omit<Mt2VariasiInput, 'aktif' | 'variasi_id'>): { ok: boolean; masuk: Mt2VariasiInput[]; pesan: string | null } {
  const lama = variasi.map(keInput);
  if (jumlahAktif(variasi) >= MT2_MAKS_VARIASI) return { ok: false, masuk: lama, pesan: `Sudah ${MT2_MAKS_VARIASI} video dicentang (batas sekali jalan). Hilangkan satu dulu.` };
  if (!baru.atasan_id && !baru.bawahan_id && !baru.lain_id) return { ok: false, masuk: lama, pesan: 'Pilih produknya dulu (atasan + bawahan, atau satu produk lain).' };
  if (!baru.lokasi_id) return { ok: false, masuk: lama, pesan: 'Pilih lokasinya dulu.' };
  if (variasi.some((v) => v.karakter_id === baru.karakter_id && v.atasan_id === (baru.atasan_id ?? null) && v.bawahan_id === (baru.bawahan_id ?? null) && v.lain_id === (baru.lain_id ?? null) && v.lokasi_id === baru.lokasi_id)) return { ok: false, masuk: lama, pesan: 'Kombinasi itu sudah ada di daftar.' };
  return { ok: true, masuk: [...lama, { ...baru, aktif: true }], pesan: null };
}

export const nomorVariasi = (id: string): string => id.toUpperCase();

// ------------------------------------------------------------------ duration choice

export type PilihanDurasi = 'contoh' | '15' | '30' | 'sendiri';
export function pilihanDurasi(target: number | null): PilihanDurasi {
  if (target === null) return 'contoh';
  if (target === 15) return '15';
  if (target === 30) return '30';
  return 'sendiri';
}
export function durasiDariPilihan(p: PilihanDurasi, sendiri: number | null): { ok: boolean; nilai: number | null; pesan: string | null } {
  if (p === 'contoh') return { ok: true, nilai: null, pesan: null };
  if (p === '15') return { ok: true, nilai: 15, pesan: null };
  if (p === '30') return { ok: true, nilai: 30, pesan: null };
  if (sendiri === null || !Number.isFinite(sendiri) || sendiri < MT2_DURASI_MIN || sendiri > MT2_DURASI_MAX) return { ok: false, nilai: null, pesan: `Durasi harus antara ${MT2_DURASI_MIN} dan ${MT2_DURASI_MAX} detik.` };
  return { ok: true, nilai: Math.round(sendiri * 10) / 10, pesan: null };
}
/** 14.2 → "14,2 dtk". */
export const detik = (n: number | null | undefined): string => (typeof n === 'number' ? `${n.toFixed(1).replace('.', ',')} dtk` : '–');

// ------------------------------------------------------------------ locations

export type TabLokasi = 'semua' | 'dalam' | 'luar' | 'favorit';
export const TAB_LOKASI: { id: TabLokasi; teks: string }[] = [
  { id: 'semua', teks: 'Semua' },
  { id: 'dalam', teks: '🏠 Dalam ruangan' },
  { id: 'luar', teks: '🌤 Luar ruangan' },
  { id: 'favorit', teks: '⭐ Tersimpan brand' },
];
export function saringLokasi<T extends { jenis: JenisLokasi; favorit?: boolean }>(list: T[], tab: TabLokasi): T[] {
  if (tab === 'dalam' || tab === 'luar') return list.filter((l) => l.jenis === tab);
  if (tab === 'favorit') return list.filter((l) => l.favorit === true);
  return list;
}
export const lokasiSiap = (l: Mt2Lokasi): boolean => l.gambar.status === 'siap';

/** Tick / untick a library location for the project (only ready ones can be used). */
export function aturLokasiPakai(ids: string[], id: string, pakai: boolean): string[] {
  const tanpa = ids.filter((x) => x !== id);
  return pakai ? [...tanpa, id] : tanpa;
}

// ------------------------------------------------------------------ tasks, scene pictures, clips

export const tugasAktif = (t: Mt2Tugas[]): boolean => t.some((x) => x.state === 'antre' || x.state === 'jalan');
export const STATE_TUGAS: Record<Mt2Tugas['state'], string> = { antre: 'antre', jalan: 'sedang dibuat', siap: 'selesai', gagal: 'gagal', batal: 'dibatalkan' };
export function ringkasTugas(t: Mt2Tugas[]): { total: number; selesai: number; jalan: number; antre: number; gagal: number; batal: number } {
  const r = { total: t.length, selesai: 0, jalan: 0, antre: 0, gagal: 0, batal: 0 };
  for (const x of t) {
    if (x.state === 'siap') r.selesai++;
    else if (x.state === 'jalan') r.jalan++;
    else if (x.state === 'antre') r.antre++;
    else if (x.state === 'gagal') r.gagal++;
    else r.batal++;
  }
  return r;
}

export function statusAdegan(a: Mt2GambarAdegan | undefined): { teks: string; kelas: 'g' | 'w' | 'n' | 'b' } {
  if (!a || a.gambar.status === 'kosong') return { teks: 'belum dibuat', kelas: 'n' };
  if (a.gambar.status === 'antre') return { teks: 'antre', kelas: 'n' };
  if (a.gambar.status === 'membuat') return { teks: 'sedang dibuat', kelas: 'n' };
  if (a.gambar.status === 'gagal') return { teks: 'gagal', kelas: 'b' };
  return a.keputusan === 'setuju' ? { teks: '✓ disetujui', kelas: 'g' } : { teks: 'perlu dicek', kelas: 'w' };
}

export interface RingkasGerak {
  total: number;
  siap: number;
  membuat: number;
  antre: number;
  gagal: number;
  /** Clips that are done but were made from a scene picture that was redone afterwards: they are not counted as finished. */
  usang: number;
  persen: number;
}
/** Progress of step 6 over the clips of the given (active) variations. Pass the scene pictures so clips made from an old picture do not count as finished. */
export function ringkasGerak(potongan: Mt2Potongan[], variasiIds: string[], adegan?: Mt2GambarAdegan[]): RingkasGerak {
  const ids = new Set(variasiIds);
  const r = { total: 0, siap: 0, membuat: 0, antre: 0, gagal: 0, usang: 0, persen: 0 };
  for (const p of potongan) {
    if (!ids.has(p.variasi_id)) continue;
    r.total++;
    if (p.status === 'siap' && adegan && potonganUsang(p, adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci))) r.usang++;
    else if (p.status === 'siap') r.siap++;
    else if (p.status === 'membuat') r.membuat++;
    else if (p.status === 'antre') r.antre++;
    else if (p.status === 'gagal') r.gagal++;
  }
  r.persen = r.total ? Math.round((r.siap / r.total) * 100) : 0;
  return r;
}

// ------------------------------------------------------------------ quality check

export const WARNA_SKOR: Record<'hijau' | 'kuning' | 'merah', string> = { hijau: 'var(--green)', kuning: 'var(--gold)', merah: 'var(--red)' };
export const warnaNilai = (n: number): string => WARNA_SKOR[warnaSkor(n)];
export const kelasSkor = (n: number): 'ok' | 'warn' | 'bad' => (({ hijau: 'ok', kuning: 'warn', merah: 'bad' }) as const)[warnaSkor(n)];
export const lebarBar = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

/** Average QC total of a variation's clips (null when none scored). */
export function skorRataVariasi(potongan: Mt2Potongan[], variasiId: string): number | null {
  const s = potongan.filter((p) => p.variasi_id === variasiId && p.qc).map((p) => p.qc?.total ?? 0);
  return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : null;
}

export { hasilUsang, potonganUsang } from '../../../../../packages/core/dist/storage/mt2.js';

export const KEPUTUSAN_TEKS: Record<string, string> = { belum: 'belum diputuskan', setuju: '✓ disetujui', ulang: '↻ diminta ulang', ganti: '✎ diganti manual' };

/** Friendly text for "route not built yet" (501) so a half-ready server does not look broken. */
export function belumTersedia(e: unknown): boolean {
  return !!e && typeof e === 'object' && ('status' in e || 'code' in e) && ((e as { status?: unknown }).status === 501 || (e as { code?: unknown }).code === 'NOT_IMPLEMENTED');
}
/** The server says "nothing to make right now" (400 / 409 / 422): normal while pictures are done or being made, not a failure. Returns its message, else null. */
export function pesanTenang(e: unknown): string | null {
  if (!e || typeof e !== 'object') return null;
  const { status, message } = e as { status?: unknown; message?: unknown };
  return (status === 400 || status === 409 || status === 422) && typeof message === 'string' && message ? message : null;
}
export const PESAN_BELUM_TERSEDIA = 'Bagian ini belum tersedia di server. Coba lagi nanti setelah server diperbarui.';

// ------------------------------------------------------------------ busy checks (to poll only while something is being made)

type Gambar = { status: string };
export const gambarSibuk = (g: Gambar | null | undefined): boolean => !!g && (g.status === 'antre' || g.status === 'membuat');
export function karakterSibuk(k: { foto_asli: Gambar; muka: Record<string, Gambar>; badan: Record<string, Gambar> } | null | undefined): boolean {
  if (!k) return false;
  return gambarSibuk(k.foto_asli) || Object.values(k.muka).some(gambarSibuk) || Object.values(k.badan).some(gambarSibuk);
}
export const pustakaSibuk = (l: { gambar: Gambar }[] | undefined): boolean => !!l && l.some((x) => gambarSibuk(x.gambar));
export const jumlahSiap = (m: Record<string, Gambar>): number => Object.values(m).filter((g) => g.status === 'siap').length;

// ------------------------------------------------------------------ what still blocks a variation (step 8)

export interface HambatanVariasi {
  /** Scenes whose picture is not approved yet (step 5). */
  gambar: number;
  /** Scenes approved but with no ready clip yet (step 6). */
  gerak: number;
  /** Ready clips made from a scene picture that was redone afterwards (step 6 again). */
  usang: number;
  /** Ready, fresh clips the team has not approved (step 7). */
  setuju: number;
  /** The first step that has to be done: 5, 6 or 7 (null = nothing blocks). */
  langkah: 5 | 6 | 7 | null;
}

/** Same order the server checks: picture approved, then clip made from that picture, then clip approved. */
export function hambatanVariasi(adegan: Mt2GambarAdegan[], potongan: Mt2Potongan[], variasiId: string): HambatanVariasi {
  const h = { gambar: 0, gerak: 0, usang: 0, setuju: 0 };
  const milik = adegan.filter((a) => a.variasi_id === variasiId);
  for (const a of milik) {
    if (a.keputusan !== 'setuju') {
      h.gambar++;
      continue;
    }
    const p = potongan.find((x) => x.variasi_id === variasiId && x.kunci === a.kunci);
    if (!p || p.status !== 'siap') h.gerak++;
    else if (potonganUsang(p, a)) h.usang++;
    else if (p.keputusan !== 'setuju') h.setuju++;
  }
  const langkah = milik.length === 0 || h.gambar > 0 ? 5 : h.gerak + h.usang > 0 ? 6 : h.setuju > 0 ? 7 : null;
  return { ...h, langkah };
}

/**
 * Tugas gerak yang memang pembuatan ULANG potongan (Cek mutu). Pembuatan pertama di langkah 4 tidak ikut:
 * kotaknya hanya ada selama ada tugas aktif untuk potongan yang sudah pernah jadi (versi > 0), dan yang
 * dihitung hanya tugas sejak tugas ulang paling awal yang masih berjalan.
 */
export function tugasUlangPotongan(tugas: Mt2Tugas[], potongan: Mt2Potongan[]): Mt2Tugas[] {
  const gerak = tugas.filter((t) => t.jenis === 'gerak');
  const pernahJadi = (t: Mt2Tugas) => potongan.some((p) => `${p.variasi_id}/${p.kunci}` === t.sasaran && p.versi > 0);
  const ulangAktif = gerak.filter((t) => (t.state === 'antre' || t.state === 'jalan') && pernahJadi(t));
  if (ulangAktif.length === 0) return [];
  const mulai = Math.min(...ulangAktif.map((t) => t.dibuat_at ?? 0));
  return gerak.filter((t) => (t.dibuat_at ?? 0) >= mulai && pernahJadi(t));
}

/**
 * "Buka di Editor": what puts a finished video on the project's timeline. An empty timeline gets it as its first
 * clip; an older version of the same video is swapped for the new one (the team's cuts and text stay); a timeline
 * holding something else is left alone.
 */
export function opsKeTimeline(tracks: readonly Pick<Track, 'kind' | 'clips'>[], ref: { media_id: string; version_id: string }, durasiMs: number): EditOp[] {
  const klip = tracks.flatMap((t) => t.clips);
  if (!klip.length) return durasiMs > 0 ? [{ op: 'add_clip', track_kind: 'video', media: ref, start_ms: 0, duration_ms: durasiMs }] : [];
  return klip.filter((c) => c.media?.media_id === ref.media_id && c.media.version_id !== ref.version_id).map((c) => ({ op: 'set_media', clip_id: c.clip_id, media: ref }));
}
