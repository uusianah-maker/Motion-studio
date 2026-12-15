import { type Bingkai, type HasilNilai, type Wilayah, histogram, irisan, kekuatanTepi, netral, skala } from './qc.js';

/**
 * Local "Wajah sama" (DESAIN-TEKNIS §4.9): the face area of a few clip frames (upper middle third)
 * against the character's face pictures (centre of each square picture). Colour histogram + edge
 * strength, best pair wins. Rough on purpose: a side angle scores lower and is shown as it is.
 */
const WAJAH_DI_KLIP: Wilayah = { x0: 0.3, y0: 0.04, x1: 0.7, y1: 0.34 };
const WAJAH_DI_FOTO: Wilayah = { x0: 0.2, y0: 0.15, x1: 0.8, y1: 0.85 };

export function nilaiWajah(klip: Bingkai[], foto: Bingkai[]): HasilNilai & { terbaik: number | null } {
  if (!foto.length) return { ...netral('Karakter belum punya gambar muka untuk dibandingkan'), terbaik: null };
  let terbaik = 0;
  for (const f of klip) {
    const hk = histogram([f], [WAJAH_DI_KLIP]);
    const tk = kekuatanTepi(f, WAJAH_DI_KLIP);
    for (const g of foto) {
      const h = irisan(hk, histogram([g], [WAJAH_DI_FOTO]));
      const tg = kekuatanTepi(g, WAJAH_DI_FOTO);
      const t = Math.max(tk, tg) === 0 ? 1 : Math.min(tk, tg) / Math.max(tk, tg);
      terbaik = Math.max(terbaik, 0.7 * h + 0.3 * t);
    }
  }
  const skor = skala(terbaik, 0.25, 0.85);
  return { skor, alasan: skor < 80 ? ['Wajah di video kurang mirip dengan karakter'] : [], terbaik };
}
