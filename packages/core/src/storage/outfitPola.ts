/**
 * Ganti Outfit membaca pola (KONTRAK-ENGINE §33.3-33.4, RANCANGAN 4.4).
 *
 * Angka pola TIDAK PERNAH diterima dari browser: browser hanya menyebut dari mana pola diambil
 * (`pola_dari`), lalu server membaca polanya sendiri: dari hasil pembacaan video contoh yang sudah
 * diperiksa (pola akhir yang sah) atau dari Pola tersimpan brand. Sound ikut diambil dari video contohnya.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readBrandFor } from './brand.js';
import { engineJobDir, isJobId } from './engine.js';
import { StorageError } from './errors.js';
import { isSafeId } from './ids.js';
import { type Pola, validatePola } from './pola.js';
import { readPolaView } from './polaApp.js';
import { bacaPolaTersimpan } from './polaSimpan.js';
import type { MediaRef } from './project.js';
import { type Workspace, readProject } from './workspace.js';

function bad(msg: string): never {
  throw new StorageError('EDIT_INVALID', msg);
}

export type PolaDari = { job_id: string } | { tersimpan: string };

/** `pola_dari` dari browser: tepat satu dari `job_id` atau `tersimpan`, tanpa field lain (terutama tanpa angka pola). */
export function validatePolaDari(x: unknown): PolaDari {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return bad('Pola belum dipilih: muat ulang halaman');
  const o = x as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== 1) return bad('Pilih video contoh atau pola tersimpan, jangan keduanya');
  if (keys[0] === 'job_id') return isJobId(o.job_id) ? { job_id: o.job_id as string } : bad('Video contoh tidak dikenal: muat ulang halaman');
  if (keys[0] === 'tersimpan') return typeof o.tersimpan === 'string' && /^p-[a-z0-9-]{1,40}$/.test(o.tersimpan) ? { tersimpan: o.tersimpan } : bad('Pola tersimpan tidak dikenal: muat ulang halaman');
  return bad('Pola belum dipilih: muat ulang halaman');
}

export interface PolaUntukOutfit {
  pola: Pola;
  /** Video contoh = sound template (media). */
  sound: MediaRef;
  asal: { jenis: 'job' | 'tersimpan'; id: string };
}

/** Pola + sound untuk satu proyek, dibaca di server. `lama-444` tidak lewat sini (jalur lama tanpa pola). */
export async function polaUntukOutfit(ws: Workspace, projectId: string, dari: PolaDari): Promise<PolaUntukOutfit> {
  const project = await readProject(ws, projectId);
  if ('tersimpan' in dari) {
    const kit = await readBrandFor(ws, project.brand_id); // brand proyek (proyek tanpa brand memakai brand bawaan workspace, seperti mesin)
    const e = await bacaPolaTersimpan(ws, kit.brand_id, dari.tersimpan);
    return { pola: validatePola({ ...e.pola, asal: 'tersimpan' }), sound: { media_id: e.sound.media_id, version_id: e.sound.version_id }, asal: { jenis: 'tersimpan', id: e.id } };
  }
  const v = await readPolaView(ws, projectId, dari.job_id);
  if (v.job.state !== 'siap') throw new StorageError('PRECONDITION', 'Pembacaan video contoh belum selesai');
  if (!v.sah || !v.pola_akhir) bad(`Pola dari video contoh belum sah: ${v.masalah.join('; ') || 'periksa polanya dulu'}`);
  const refs = await fsp
    .readFile(path.join(engineJobDir(ws, projectId, dari.job_id), 'refs.json'), 'utf8')
    .then((t) => (JSON.parse(t) as { refs?: Record<string, MediaRef> }).refs ?? {})
    .catch(() => ({}) as Record<string, MediaRef>);
  const sound = refs['$sumber:contoh'];
  if (!sound || !isSafeId(sound.media_id) || !isSafeId(sound.version_id)) bad('Video contoh job itu tidak tercatat');
  return { pola: validatePola(v.pola_akhir), sound: { media_id: sound.media_id, version_id: sound.version_id }, asal: { jenis: 'job', id: dari.job_id } };
}
