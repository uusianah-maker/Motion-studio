import type { DriveEntry } from '../api';

/**
 * Pembantu Beat Spot yang dipakai dua tab (halaman "ikut video contoh" dan halaman lama "potong di ketukan").
 * Owner 25 Nov 2026: footage / sound boleh datang dari link berbagi Google Drive (server yang mengunduh).
 */
export const AUDIO = /\.(wav|mp3|m4a|aac|ogg|flac)$/i;
export const DRIVE = /^https:\/\/(drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com)\//i;
export const FOLDER = /\/drive\/(u\/\d+\/)?folders\//;
export type FolderIsi = { state: 'muat' } | { state: 'ok'; files: DriveEntry[] } | { state: 'gagal'; pesan: string };

/** Links pasted one per line (or separated by spaces), duplicates dropped. */
export function driveLinks(text: string): string[] {
  return [...new Set(text.split(/\s+/).map((l) => l.trim()).filter(Boolean))];
}
/** Short label for a Drive link before it is downloaded (the file name comes from Drive). */
export const driveLabel = (l: string) => {
  const id = l.match(/\/d\/([^/?#]+)/)?.[1] ?? l.match(/[?&]id=([^&#]+)/)?.[1] ?? l;
  return `Google Drive …${id.slice(-6)}`;
};

/** File name → a source id the engine accepts (`$sumber:<id>`), unique in this job. */
export function sourceIds(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const base = (n.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'footage').slice(0, 34);
    let id = base;
    for (let i = 2; used.has(id.toLowerCase()); i++) id = `${base}-${i}`;
    used.add(id.toLowerCase());
    return id;
  });
}

/** Detik → "3,7 dtk" (koma desimal, gaya Indonesia). */
export const dtk = (n: number | null | undefined, d = 1) => (typeof n === 'number' && Number.isFinite(n) ? `${n.toFixed(d).replace('.', ',')} dtk` : '–');

/** Tempo untuk tampilan: satu angka di belakang koma ("119,9"), bukan dibulatkan ke bilangan bulat. */
export const tempoTeks = (bpm: number): string => bpm.toFixed(1).replace('.', ',');

/**
 * Hasil periksa gambar AI yang tidak lulus -> kalimat sehari-hari (kode mesin dan angka teknisnya tidak ditampilkan).
 * Sama dengan KET_CEK di mesin (outfit.py); kode yang tidak dikenal tetap jadi kalimat biasa.
 */
const KET_CEK: Record<string, string> = {
  ukuran: 'ukuran gambar belum sesuai',
  latar_tetap: 'latar ikut berubah',
  baju_berubah: 'baju belum berubah',
  warna_bawahan: 'warna celana belum sesuai',
};
export const ketCek = (cek: { cek: string; lulus: boolean }[]): string =>
  [...new Set(cek.filter((c) => !c.lulus).map((c) => KET_CEK[c.cek] ?? 'ada yang perlu dicek tim'))].join('; ');

/** "Melambat sebelum berhenti" (§33.10): pilihan ketukan, bawaan untuk job baru, kecepatan bagian pelan. */
export const LAMBAT_PILIHAN: { id: number; label: string }[] = [
  { id: 0, label: 'Mati' },
  { id: 1, label: '1 ketukan' },
  { id: 2, label: '2 ketukan (bawaan)' },
  { id: 3, label: '3 ketukan' },
];
export const LAMBAT_BAWAAN = 2;
export const LAMBAT_KECEPATAN = 0.5;
/**
 * Ketukan pelan yang benar-benar dipakai satu adegan (sama dengan mesin, outfit.py `lambat_efektif`): jalan 1 ketukan tidak diperlambat,
 * selalu menyisakan paling sedikit 1 ketukan jalan biasa (jalan 2 ketukan: 1 pelan; jalan 3: paling banyak 2).
 */
export const lambatEfektif = (jalanKetukan: number, minta: number): number => (minta <= 0 || jalanKetukan < 2 ? 0 : Math.min(minta, jalanKetukan - 1));

/**
 * Panjang footage minimal untuk satu adegan: sama persis dengan mesin (outfit.py: (jalan_ketukan - ketukan pelan x 0,5) x detik per ketukan + 0,1 dtk).
 * Bagian pelan memakai footage lebih pendek: 2 ketukan pelan hanya menghabiskan 1 ketukan footage.
 */
export const butuhDetik = (jalanKetukan: number, spb: number, lambat = 0): number =>
  (jalanKetukan - lambatEfektif(jalanKetukan, lambat) * (1 - LAMBAT_KECEPATAN)) * spb + 0.1;

/**
 * Apakah footage di satu kotak cukup panjang? `pinjam` = panjang footage yang dipinjam dari kotak lain
 * (kotak peminjam dicek terhadap kebutuhannya sendiri). Panjang belum diketahui = dianggap cukup (dicek lagi saat disiapkan).
 */
export const cukupPanjang = (detik: number | undefined, jalanKetukan: number, spb: number, lambat = 0): boolean =>
  typeof detik !== 'number' || detik >= butuhDetik(jalanKetukan, spb, lambat);
