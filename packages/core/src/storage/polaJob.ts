/**
 * Pola dari job `pola` mesin (KONTRAK-ENGINE §33.1–33.2) untuk disimpan sebagai Pola tersimpan.
 * Angka pola SELALU dibaca server dari berkas job (`out/pola.json`), tidak pernah dari browser.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readBrandFor } from './brand.js';
import { engineJobDir, isJobId } from './engine.js';
import { StorageError } from './errors.js';
import { isSafeId } from './ids.js';
import { type Pola, type PolaSemu, polaDariBaca } from './pola.js';
import type { MediaRef } from './project.js';
import { salinKeBersama } from './polaSimpan.js';
import { type Workspace, readProject } from './workspace.js';

function bad(msg: string): never {
  throw new StorageError('EDIT_INVALID', msg);
}

/** JSON apa adanya; berkas tidak ada / rusak → null (tidak ada yang dipercaya sebelum divalidasi). */
async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export interface PolaDariJob {
  pola: Pola;
  semu: PolaSemu[];
  durasi: number | null;
  /** Video contoh (sumber `$sumber:contoh` job itu): suaranya jadi sound pola. */
  sound: MediaRef;
  /** Brand proyek job ini (pola tersimpan hanya boleh masuk ke brand yang sama). */
  brand_id: string | null;
}

/** Tolak (422) bila video contoh job ini milik brand lain daripada brand yang dituju. */
export function samaBrand(dasar: { brand_id: string | null }, brandId: string): void {
  if (dasar.brand_id !== brandId) throw new StorageError('EDIT_INVALID', 'Video contoh ini milik brand lain');
}

/** Baca job pola yang SELESAI (status siap) dan turunkan pola dari bacaan sistem (+ pecah potongan semu pilihan tim). */
export async function polaDariJob(ws: Workspace, projectId: string, jobId: string, opts: { pecah?: string[] } = {}): Promise<PolaDariJob> {
  if (!isSafeId(projectId) || !isJobId(jobId)) return bad('Permintaan tidak sah: muat ulang halaman');
  const proyek = await readProject(ws, projectId);
  const jdir = engineJobDir(ws, projectId, jobId);
  const job = await readJson<{ mode?: unknown }>(path.join(jdir, 'job.json'));
  if (!job) throw new StorageError('NOT_FOUND', 'Job tidak ditemukan', { job_id: jobId });
  if (job.mode !== 'pola') bad('Job ini bukan pembacaan video contoh (mode pola)');
  const st = await readJson<{ state?: unknown }>(path.join(jdir, 'status.json'));
  if (!st || st.state !== 'siap') throw new StorageError('PRECONDITION', 'Pembacaan video contoh belum selesai');
  const baca = await readJson<unknown>(path.join(jdir, 'out', 'pola.json'));
  if (!baca) throw new StorageError('PRECONDITION', 'Hasil baca video contoh (pola.json) tidak ada');
  const { pola, semu, durasi } = polaDariBaca(baca, { pecah: opts.pecah ?? [] });
  const refs = (await readJson<{ refs?: Record<string, MediaRef> }>(path.join(jdir, 'refs.json')))?.refs ?? {};
  const sound = refs['$sumber:contoh'];
  if (!sound || !isSafeId(sound.media_id) || !isSafeId(sound.version_id)) bad('Video contoh pekerjaan ini tidak tercatat');
  const brand = await readBrandFor(ws, proyek.brand_id);
  return { pola, semu, durasi, sound: { media_id: sound!.media_id, version_id: sound!.version_id }, brand_id: brand.brand_id || null };
}

/**
 * Gambar sampul dari mesin, disalin ke media bersama (null kalau tidak ada). Dipanggil SESUDAH semua pengecekan
 * (nama, batas, revisi, brand, pilihan) lolos supaya permintaan yang ditolak tidak meninggalkan salinan yatim.
 */
export async function sampulDariJob(ws: Workspace, projectId: string, jobId: string): Promise<MediaRef | null> {
  if (!isSafeId(projectId) || !isJobId(jobId)) return bad('Permintaan tidak sah: muat ulang halaman');
  const sampulFile = path.join(engineJobDir(ws, projectId, jobId), 'out', 'pola', 'sampul.jpg');
  if (!(await fsp.stat(sampulFile).then((s) => s.isFile(), () => false))) return null;
  // Sampul hanya hiasan: kalau tidak bisa disalin, pola tetap disimpan tanpa sampul.
  try {
    return await salinKeBersama(ws, sampulFile, 'Sampul pola');
  } catch {
    return null;
  }
}
