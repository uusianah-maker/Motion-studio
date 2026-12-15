/**
 * Job `pola` (KONTRAK-ENGINE §33.1): mesin membaca video contoh jadi pola ketukan. Hanya validasi
 * permintaan dari browser; tidak ada AI dan tidak ada render di sini.
 */
import { StorageError } from './errors.js';
import { isSafeId } from './ids.js';
import type { EngineJobInput } from './engine.js';

/** Gambar kecil per detik untuk AI pemeriksa (kontrak: 2 atau 4, bawaan 4). */
export const POLA_LEMBAR_HZ = [2, 4] as const;
export const POLA_KUNCI_SUMBER = '$sumber:contoh';

function bad(msg: string): never {
  throw new StorageError('EDIT_INVALID', msg);
}

export function validatePolaJob(o: Record<string, unknown>): EngineJobInput {
  const extra = Object.keys(o).filter((k) => !['project_id', 'mode', 'sources', 'pola'].includes(k));
  if (extra.length) bad('ada isian yang tidak dikenal');
  if (!isSafeId(o.project_id)) bad('Proyek tidak dikenal: muat ulang halaman');
  if (!Array.isArray(o.sources) || o.sources.length !== 1) bad('Baca video contoh butuh tepat satu video');
  const so = ((o.sources as unknown[])[0] ?? {}) as Record<string, unknown>;
  const r = (so.ref ?? {}) as Record<string, unknown>;
  if (so.kunci !== POLA_KUNCI_SUMBER) bad('Baca video contoh: sumber video contoh tidak sah, muat ulang halaman');
  if (!isSafeId(r.media_id) || !isSafeId(r.version_id)) bad('Video contoh tidak dikenal: muat ulang halaman');
  const po = o.pola === undefined ? {} : o.pola;
  if (typeof po !== 'object' || po === null || Array.isArray(po)) bad('Pengaturan baca video contoh tidak sah: muat ulang halaman');
  const pk = Object.keys(po as object).filter((k) => k !== 'lembar_hz');
  if (pk.length) bad('pola: ada isian yang tidak dikenal');
  const hz = (po as Record<string, unknown>).lembar_hz ?? 4;
  if (hz !== 2 && hz !== 4) bad('Pilihan kecepatan gambar baca tidak dikenal: muat ulang halaman');
  return {
    project_id: o.project_id as string,
    mode: 'pola',
    sources: [{ kunci: POLA_KUNCI_SUMBER, ref: { media_id: r.media_id as string, version_id: r.version_id as string } }],
    preset: 'pola',
    brief: { produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' },
    ai: false,
    pola: { lembar_hz: hz },
  };
}
