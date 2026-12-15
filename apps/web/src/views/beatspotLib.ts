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

/** Panjang footage minimal untuk satu adegan: sama persis dengan mesin (outfit.py: jalan_ketukan x detik per ketukan + 0,1 dtk). */
export const butuhDetik = (jalanKetukan: number, spb: number): number => jalanKetukan * spb + 0.1;

/**
 * Apakah footage di satu kotak cukup panjang? `pinjam` = panjang footage yang dipinjam dari kotak lain
 * (kotak peminjam dicek terhadap kebutuhannya sendiri). Panjang belum diketahui = dianggap cukup (dicek lagi saat disiapkan).
 */
export const cukupPanjang = (detik: number | undefined, jalanKetukan: number, spb: number): boolean =>
  typeof detik !== 'number' || detik >= butuhDetik(jalanKetukan, spb);
