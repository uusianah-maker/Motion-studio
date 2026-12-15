/**
 * Titik zoom (pusat zoom) di Inspector — fungsi murni supaya bisa dites tanpa React.
 * Arti x/y efek zoom: titik di kanvas (0..1) yang tetap diam saat gambar membesar. Mesin mengisi
 * titik ini otomatis (wajah/produk); tim bisa menggesernya manual di sini (aturan owner: otomatis
 * wajib bisa diubah manual).
 */

/** Batas atas area aman di atas caption bawah (caption y 0,75 dikurangi 0,12). */
export const BATAS_ATAS_CAPTION = 0.63;

const jepit = (v: number) => Math.min(1, Math.max(0, v));
const bulat = (v: number) => Math.round(jepit(v) * 100) / 100;

/** Persen 0–100 untuk ditampilkan di slider. */
export const persenTitik = (v: number | undefined, cadangan: number): number => Math.round(jepit(Number.isFinite(v) ? (v as number) : cadangan) * 100);

/** Titik dari klik di kotak kecil (posisi piksel di dalam kotak selebar w x h). */
export function titikDariKlik(px: number, py: number, w: number, h: number): { x: number; y: number } {
  return { x: bulat(w > 0 ? px / w : 0.5), y: bulat(h > 0 ? py / h : 0.5) };
}

/** Sama dengan titik bawaan (selisih < 0,5%)? */
export const titikBawaan = (x: number, y: number, yBawaan: number): boolean => Math.abs(x - 0.5) < 0.005 && Math.abs(y - yBawaan) < 0.005;

/** Penjelasan titik dalam bahasa sehari-hari, mis. "agak atas, tengah". */
export function katakanTitik(x: number, y: number): string {
  const v = y < 0.3 ? 'atas' : y < 0.46 ? 'agak atas' : y <= 0.54 ? 'tengah' : y <= 0.7 ? 'agak bawah' : 'bawah';
  const h = x < 0.3 ? 'kiri' : x < 0.46 ? 'agak kiri' : x <= 0.54 ? 'tengah' : x <= 0.7 ? 'agak kanan' : 'kanan';
  return v === 'tengah' && h === 'tengah' ? 'tepat di tengah' : `${v}, ${h === 'tengah' ? 'tengah' : h}`;
}

/** Peringatan bila titik masuk area tulisan bawah (wajah bisa terdorong ke caption). */
export const titikDiAreaCaption = (y: number): boolean => y > BATAS_ATAS_CAPTION + 1e-9;
