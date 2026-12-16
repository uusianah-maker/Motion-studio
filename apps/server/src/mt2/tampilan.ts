import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { MEDIA_AREAS, isStorageError, readEngineStatus, readTransferView } from '../core.js';
import type { Workspace } from '../core.js';
import { loadRegistryRO } from '../../../../packages/core/dist/storage/registry.js';
import { ApiError, toApiError } from '../errors.js';
import { MT2_LANGKAH, type Mt2Antrean, type Mt2Ref, type Mt2Langkah, type Mt2Potongan, type Mt2ProyekInti, type Mt2ProyekRingkas, type Mt2ProyekView, type Mt2StatusLangkah, type Mt2Tugas, hasilUsang, kunciAdegan, potonganUsang } from './kontrak.js';
import { bacaAdegan, bacaHasil, bacaInti, bacaKarakter, bacaMusik, bacaPotongan, bacaProduk, bacaQc, bacaVariasi, dirProyek, sasaranItem } from './simpan.js';

/**
 * Motion Transfer v2 — the one answer the wizard reads (team produk-variasi-adegan owns this file).
 * Reads every module's JSON (read-only) and merges qc.json into the clips: a QC entry only counts for
 * the clip VERSION it scored.
 */

/** Below this confidence the automatic guess of a product type asks the team to check it. */
export const YAKIN_RAGU = 0.6;

type StatusTransfer = 'menunggu' | 'berjalan' | 'siap' | 'ditolak' | 'gagal' | null;
/** Extra facts about step 1 that the stored JSON alone cannot tell. */
export interface KeteranganLangkah {
  /** State of the engine transfer job (null = no job / unreadable). */
  transfer?: StatusTransfer;
  /** Scene keys of the transfer job (null = job not ready / unknown). */
  kunciAdegan?: string[] | null;
  /** "Tanpa muka" projects: the character has a body picture or its photo (enough to draw neck-down). */
  badanSiap?: boolean;
}

export async function susunProyekView(ws: Workspace, projectId: string, antrean: Mt2Antrean): Promise<Mt2ProyekView> {
  const inti = await bacaInti(ws, projectId);
  if (!inti) throw new ApiError(404, 'NOT_FOUND', 'Proyek Motion Transfer tidak ada');
  const [produk, musik, variasi, adegan, potonganMentah, qc, hasil] = await Promise.all([
    bacaProduk(ws, projectId),
    bacaMusik(ws, projectId),
    bacaVariasi(ws, projectId),
    bacaAdegan(ws, projectId),
    bacaPotongan(ws, projectId),
    bacaQc(ws, projectId),
    bacaHasil(ws, projectId),
  ]);
  const potongan: Mt2Potongan[] = potonganMentah.map((p) => {
    const q = qc[sasaranItem(p.variasi_id, p.kunci)];
    return q && q.versi === p.versi ? { ...p, qc: q.qc, keputusan: q.keputusan } : { ...p, qc: null, keputusan: 'belum' };
  });
  const semua = antrean.daftar({ project_id: projectId });
  const tugas = [...semua.filter((t) => t.state === 'antre' || t.state === 'jalan'), ...semua.filter((t) => t.state !== 'antre' && t.state !== 'jalan').slice(-30)];
  const v: Mt2ProyekView = { inti, produk, musik, variasi, adegan, potongan, hasil, tugas, langkah: {} as Mt2ProyekView['langkah'] };
  const karakter = inti.karakter_id ? await bacaKarakter(ws, inti.brand_id, inti.karakter_id).catch(() => null) : null;
  const tugasBrand = inti.karakter_id ? antrean.daftar({ brand_id: inti.brand_id }).filter((t) => t.sasaran.startsWith(`karakter/${inti.karakter_id}/`)) : [];
  const badanSiap = !!karakter && (karakter.foto_asli?.status === 'siap' || Object.values(karakter.badan ?? {}).some((g) => g?.status === 'siap'));
  v.langkah = hitungLangkah(v, karakter?.status ?? null, tugasBrand, { ...(await keteranganTransfer(ws, inti)), badanSiap });
  return v;
}

/** Engine job state + the scene keys (cheap small JSON reads; any problem = unknown). */
async function keteranganTransfer(ws: Workspace, inti: Mt2ProyekInti): Promise<KeteranganLangkah> {
  if (!inti.transfer_job_id) return { transfer: null, kunciAdegan: null };
  const st = await readEngineStatus(ws, inti.project_id, inti.transfer_job_id).catch(() => null);
  if (!st) return { transfer: null, kunciAdegan: null };
  if (st.state !== 'siap') return { transfer: st.state, kunciAdegan: null };
  const tv = await readTransferView(ws, inti.project_id, inti.transfer_job_id).catch(() => null);
  return { transfer: 'siap', kunciAdegan: tv ? tv.adegan.map((a) => kunciAdegan(a.id)) : null };
}

const jalan = (ts: Mt2Tugas[], jenis: Mt2Tugas['jenis']) => ts.some((t) => t.jenis === jenis && (t.state === 'antre' || t.state === 'jalan'));

/** Status per wizard step (DESAIN-TEKNIS §4.11, §5.3). */
export function hitungLangkah(
  v: Omit<Mt2ProyekView, 'langkah'>,
  statusKarakter: 'draf' | 'muka_siap' | 'terkunci' | null,
  tugasKarakter: Mt2Tugas[],
  ket: KeteranganLangkah = {},
): Record<Mt2Langkah, Mt2StatusLangkah> {
  const out = Object.fromEntries(MT2_LANGKAH.map((l) => [l, 'belum'])) as Record<Mt2Langkah, Mt2StatusLangkah>;
  const { inti } = v;

  // 1 Video contoh: no job yet = belum; job running / waiting, or ready but not yet read = berjalan; refused / failed = gagal.
  out.video = !inti.transfer_job_id ? 'belum' : inti.durasi_contoh !== null ? 'selesai' : ket.transfer === 'gagal' || ket.transfer === 'ditolak' ? 'gagal' : 'berjalan';

  // 2 Karakter: chosen but not locked (8 faces + 8 bodies) = perlu_dicek.
  // "Tanpa muka": no face angles needed, the photo or a body picture is enough.
  const cukup = statusKarakter === 'terkunci' || ((inti.wajah ?? 'pakai') === 'tanpa' && ket.badanSiap === true);
  out.karakter = !inti.karakter_id ? 'belum' : tugasKarakter.some((t) => t.state === 'antre' || t.state === 'jalan') ? 'berjalan' : cukup ? 'selesai' : 'perlu_dicek';

  // 3 Lokasi
  out.lokasi = inti.lokasi_ids.length ? 'selesai' : 'belum';

  // 4 Produk, musik & variasi
  const aktif = v.variasi.filter((x) => x.aktif);
  const dipakai = new Set(aktif.flatMap((x) => [x.atasan_id, x.bawahan_id, x.lain_id]).filter((x): x is string => !!x));
  const ragu = v.produk.some((p) => p.jenis_sumber === 'mesin' && p.yakin < YAKIN_RAGU && (dipakai.has(p.produk_id) || !aktif.length));
  out.produk = v.musik.status === 'mengambil' ? 'berjalan' : !v.produk.length ? 'belum' : !aktif.length || ragu || v.musik.status === 'gagal' ? 'perlu_dicek' : 'selesai';

  // 5 Gambar adegan: only the scenes the transfer job has now count (older keys are ignored).
  const ids = new Set(aktif.map((x) => x.variasi_id));
  const kunciSekarang = ket.kunciAdegan ? new Set(ket.kunciAdegan) : null;
  const adegan = v.adegan.filter((a) => ids.has(a.variasi_id) && (!kunciSekarang || kunciSekarang.has(a.kunci)));
  const lengkap = (): boolean => {
    if (!kunciSekarang) return true;
    for (const x of aktif) for (const k of kunciSekarang) if (!adegan.some((a) => a.variasi_id === x.variasi_id && a.kunci === k)) return false;
    return true;
  };
  out.adegan = jalan(v.tugas, 'adegan')
    ? 'berjalan'
    : !adegan.length
      ? 'belum'
      : adegan.some((a) => a.gambar.status === 'gagal')
        ? 'gagal'
        : adegan.every((a) => a.gambar.status === 'siap' && a.keputusan === 'setuju') && lengkap()
          ? 'selesai'
          : 'perlu_dicek';

  // 6 Gerakkan … 8 Gabung (other team's data; read only). 6 and 7 are only 'selesai' when every scene of every active variation has its clip (a variation added later has none yet).
  const pot = v.potongan.filter((p) => ids.has(p.variasi_id));
  // A clip made from a scene picture that was redone afterwards still moves the OLD picture: steps 6–8 are not "selesai" until it is made again.
  const klipUsang = pot.some((p) => potonganUsang(p, v.adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci)));
  out.gerak = jalan(v.tugas, 'gerak') ? 'berjalan' : !pot.length ? 'belum' : pot.some((p) => p.status === 'gagal') ? 'gagal' : pot.every((p) => p.status === 'siap') && pot.length >= adegan.length && !klipUsang ? 'selesai' : 'perlu_dicek';
  out.qc = jalan(v.tugas, 'qc') ? 'berjalan' : !pot.some((p) => p.qc) ? 'belum' : pot.every((p) => p.keputusan === 'setuju') && pot.length >= adegan.length && !klipUsang ? 'selesai' : 'perlu_dicek';
  const hasil = v.hasil.filter((h) => ids.has(h.variasi_id) && h.status !== 'belum');
  const hasilBasi = hasil.some((h) => hasilUsang(h, pot, h.variasi_id, v.adegan));
  out.gabung = jalan(v.tugas, 'gabung')
    ? 'berjalan'
    : !hasil.length
      ? 'belum'
      : hasil.some((h) => h.status === 'gagal')
        ? 'gagal'
        : hasil.length >= aktif.length && hasil.every((h) => h.status === 'siap') && !hasilBasi && !klipUsang
          ? 'selesai'
          : 'perlu_dicek';
  return out;
}

/** Newest change of any MT2 JSON of the project (other modules do not touch proyek.json). */
async function perubahanTerakhir(ws: Workspace, projectId: string): Promise<number> {
  const dir = dirProyek(ws, projectId);
  const nama = await fsp.readdir(dir).catch(() => [] as string[]);
  let maks = 0;
  for (const n of nama.filter((x) => x.endsWith('.json') || x.endsWith('.jsonl'))) {
    const st = await fsp.stat(path.join(dir, n)).catch(() => null);
    if (st) maks = Math.max(maks, Math.floor(st.mtimeMs));
  }
  return maks;
}

export async function ringkasProyek(ws: Workspace, nama: string, inti: Mt2ProyekInti, antrean: Mt2Antrean): Promise<Mt2ProyekRingkas> {
  const v = await susunProyekView(ws, inti.project_id, antrean);
  return {
    project_id: inti.project_id,
    nama,
    brand_id: inti.brand_id,
    karakter_id: inti.karakter_id,
    variasi_aktif: v.variasi.filter((x) => x.aktif).length,
    hasil_siap: v.hasil.filter((h) => h.status === 'siap').length,
    langkah: v.langkah,
    updated_at: Math.max(inti.updated_at, await perubahanTerakhir(ws, inti.project_id)),
  };
}

// ------------------------------------------------------------------ small helpers shared by the five modules of this team

/** Run storage-core code and turn its errors (404 / 422 …) into the same ApiError the HTTP layer would answer. */
export async function bungkusStorage<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw isStorageError(e) ? toApiError(e) : e;
  }
}

/** Who did it (for the decision log): the signed-in account, null in local-token mode. */
export const olehDari = (ctx: { user: { email: string } | null }): string | null => ctx.user?.email ?? null;

/** proyek.json or a 404 (also the safe-id check of the project id). */
export async function muatInti(ws: Workspace, projectId: string): Promise<Mt2ProyekInti> {
  const inti = await bacaInti(ws, projectId);
  if (!inti) throw new ApiError(404, 'NOT_FOUND', 'Proyek Motion Transfer tidak ada');
  return inti;
}

/** A Media version the team may use: active and intact. */
export async function periksaMedia(ws: Workspace, ref: Mt2Ref) {
  const v = (await loadRegistryRO(ws)).versions[ref.version_id];
  if (!v || v.media_id !== ref.media_id) throw new ApiError(404, 'NOT_FOUND', 'Media tidak ditemukan');
  if (v.lifecycle !== 'active') throw new ApiError(409, 'CONFLICT', 'Media ada di Trash atau sudah dihapus');
  if (v.integrity !== 'ok') throw new ApiError(409, 'INTEGRITY', 'Media berubah atau hilang; perlu diperiksa dulu');
  return v;
}

/** Run `fn` with the local file of an active Media version (the file only lives during `fn`). */
export async function denganBerkasMedia<T>(ws: Workspace, ref: Mt2Ref, fn: (abs: string) => Promise<T>): Promise<T> {
  const v = await periksaMedia(ws, ref);
  return ws.blobs.withLocalFile(await ws.blobs.resolve(v.rel_path, MEDIA_AREAS), fn);
}

/** `{ media_id, version_id }` from a request body, or null when it is not one. */
export function bacaRef(x: unknown): Mt2Ref | null {
  const o = (x ?? {}) as Record<string, unknown>;
  const id = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  return typeof o.media_id === 'string' && typeof o.version_id === 'string' && id.test(o.media_id) && id.test(o.version_id) ? { media_id: o.media_id, version_id: o.version_id } : null;
}
