/**
 * Pola tersimpan per brand (Beat Spot "ganti baju ikut video contoh", PRD P3, KONTRAK-ENGINE §33).
 *
 * Satu pola tersimpan = pola ketukan (`beatspot-pola/1`) + sound video contoh (media bersama), supaya
 * tim tidak perlu mengunggah video contoh lagi. File: `.motionstudio/beatspot-pola/<brand_id>.json`
 * (di samping `katalog/`), jadi bertahan setelah server dinyalakan ulang. Sound dan sampul ikut
 * dilindungi dari Auto Trash (indeks dependensi, holder `brand` slot `pola`).
 *
 * "Pola 4-4-4 (lama)" tidak disimpan di file: selalu ada paling atas, tidak bisa diubah / dihapus,
 * dan berarti jalur Ganti Outfit lama (§29).
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { audit } from './audit.js';
import { readBrand } from './brand.js';
import { StorageError } from './errors.js';
import { isSafeId } from './ids.js';
import { readJson, writeJsonAtomic } from './jsonStore.js';
import { MEDIA_AREAS } from './permissions.js';
import { type Pola, POLA_LAMA_444, type PolaUbah, polaDetik, polaKetukan, polaTampil, terapkanUbah, validatePola, type AdeganTampil } from './pola.js';
import type { MediaRef } from './project.js';
import { importMedia, loadRegistry } from './registry.js';
import { LAYOUT, type Workspace, withWorkspaceLock } from './workspace.js';

export const POLA_SIMPAN_LIMITS = { pola: 30, nama: 60, catatan: 200, namaSound: 120 } as const;

export interface PolaTersimpan {
  id: string;
  nama: string;
  catatan: string;
  pola: Pola;
  sound: MediaRef;
  nama_sound: string;
  durasi_sound: number | null;
  sampul: MediaRef | null;
  dari_job: { project_id: string; job_id: string } | null;
  dibuat_at: number;
  dibuat_oleh: 'user';
}
export interface PolaSimpanFile {
  schema: 'beatspot-pola-simpan/1';
  brand_id: string;
  revision: number;
  updated_at: number;
  pola: PolaTersimpan[];
}
/** Satu baris daftar untuk tampilan (tanpa path): pola tersimpan atau pola bawaan lama. */
export interface PolaDaftarItem {
  id: string;
  nama: string;
  catatan: string;
  bawaan: boolean;
  /** null untuk pola bawaan lama (jalur §29). */
  pola: Pola | null;
  adegan: AdeganTampil[];
  ketukan: number;
  detik: number;
  sound: MediaRef | null;
  nama_sound: string | null;
  durasi_sound: number | null;
  sampul: MediaRef | null;
  dibuat_at: number | null;
  ringkas: string;
}

function bad(msg: string): never {
  throw new StorageError('EDIT_INVALID', msg);
}
const ID = /^p-[a-z0-9-]{1,40}$/;
const dir = (ws: Workspace) => path.join(ws.root, LAYOUT.meta, 'beatspot-pola');
const file = (ws: Workspace, brandId: string) => path.join(dir(ws), `${brandId}.json`);

const teks = (v: unknown, what: string, max: number, wajib: boolean): string => {
  if (v === undefined || v === null) return wajib ? bad(`${what} wajib diisi`) : '';
  if (typeof v !== 'string') bad(`${what} harus teks`);
  const s = [...(v as string)].map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').trim();
  if (wajib && !s) bad(`${what} wajib diisi`);
  if ([...s].length > max) bad(`${what} maksimal ${max} huruf`);
  return s;
};
const kunciNama = (n: string) => n.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const ref = (x: unknown, what: string): MediaRef => {
  const r = (x ?? {}) as Record<string, unknown>;
  if (!isSafeId(r.media_id) || !isSafeId(r.version_id)) return bad(`${what} tidak sah`);
  return { media_id: r.media_id, version_id: r.version_id };
};

function idDariNama(nama: string, used: Set<string>): string {
  const base = (nama.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'pola').slice(0, 30);
  let id = `p-${base}`;
  for (let i = 2; used.has(id); i++) id = `p-${base}-${i}`;
  return id;
}

function validateEntry(x: unknown, i: number): PolaTersimpan {
  const o = (x ?? {}) as Record<string, unknown>;
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return bad(`pola[${i}] harus objek`);
  if (typeof o.id !== 'string' || !ID.test(o.id)) bad(`pola[${i}].id tidak sah`);
  const dari = o.dari_job as Record<string, unknown> | null | undefined;
  if (dari !== null && dari !== undefined && (!isSafeId(dari.project_id) || typeof dari.job_id !== 'string' || !/^[A-Z0-9]{2,5}-\d{8}-\d{3}$/.test(dari.job_id))) bad(`pola[${i}].dari_job tidak sah`);
  if (typeof o.dibuat_at !== 'number') bad(`pola[${i}].dibuat_at tidak sah`);
  const dur = o.durasi_sound;
  if (dur !== null && dur !== undefined && (typeof dur !== 'number' || !Number.isFinite(dur) || dur < 0)) bad(`pola[${i}].durasi_sound tidak sah`);
  return {
    id: o.id as string,
    nama: teks(o.nama, `pola[${i}].nama`, POLA_SIMPAN_LIMITS.nama, true),
    catatan: teks(o.catatan, `pola[${i}].catatan`, POLA_SIMPAN_LIMITS.catatan, false),
    pola: validatePola(o.pola, `pola[${i}].pola`),
    sound: ref(o.sound, `pola[${i}].sound`),
    nama_sound: teks(o.nama_sound, `pola[${i}].nama_sound`, POLA_SIMPAN_LIMITS.namaSound, false),
    durasi_sound: typeof dur === 'number' ? dur : null,
    sampul: o.sampul === null || o.sampul === undefined ? null : ref(o.sampul, `pola[${i}].sampul`),
    dari_job: dari === null || dari === undefined ? null : { project_id: dari.project_id as string, job_id: dari.job_id as string },
    dibuat_at: o.dibuat_at,
    dibuat_oleh: 'user',
  };
}

function validateStored(x: unknown): PolaSimpanFile {
  const o = (x ?? {}) as Record<string, unknown>;
  if (o.schema !== 'beatspot-pola-simpan/1' || !isSafeId(o.brand_id) || !Number.isSafeInteger(o.revision) || typeof o.updated_at !== 'number' || !Array.isArray(o.pola)) throw new StorageError('WORKSPACE_INVALID', 'file pola tersimpan tidak valid');
  if (o.pola.length > POLA_SIMPAN_LIMITS.pola) throw new StorageError('WORKSPACE_INVALID', 'terlalu banyak pola tersimpan');
  const ids = new Set<string>();
  const pola = (o.pola as unknown[]).map((p, i) => {
    const e = validateEntry(p, i);
    if (ids.has(e.id)) throw new StorageError('WORKSPACE_INVALID', 'id pola kembar');
    ids.add(e.id);
    return e;
  });
  return { schema: 'beatspot-pola-simpan/1', brand_id: o.brand_id as string, revision: o.revision as number, updated_at: o.updated_at as number, pola };
}

export async function readPolaSimpan(ws: Workspace, brandId: string): Promise<PolaSimpanFile> {
  if (!isSafeId(brandId)) bad('Brand tidak dikenal: muat ulang halaman');
  try {
    await fsp.stat(file(ws, brandId));
  } catch {
    return { schema: 'beatspot-pola-simpan/1', brand_id: brandId, revision: 0, updated_at: 0, pola: [] };
  }
  return readJson(file(ws, brandId), validateStored);
}

const lamaItem = (): PolaDaftarItem => ({
  id: POLA_LAMA_444.id,
  nama: POLA_LAMA_444.nama,
  catatan: '',
  bawaan: true,
  pola: null,
  adegan: [],
  ketukan: 0,
  detik: 0,
  sound: null,
  nama_sound: null,
  durasi_sound: null,
  sampul: null,
  dibuat_at: null,
  ringkas: `Pola lama: jalan ${POLA_LAMA_444.jalan_ketukan} ketukan, diam ${POLA_LAMA_444.diam_ketukan} ketukan, ditutup kartu foto katalog (${POLA_LAMA_444.penutup_ketukan} ketukan). Maksimal ${POLA_LAMA_444.maks_footage} footage; sound diunggah tim.`,
});

export function tampilPola(e: PolaTersimpan): PolaDaftarItem {
  const k = polaKetukan(e.pola);
  return {
    id: e.id,
    nama: e.nama,
    catatan: e.catatan,
    bawaan: false,
    pola: e.pola,
    adegan: polaTampil(e.pola),
    ketukan: k,
    detik: polaDetik(e.pola),
    sound: e.sound,
    nama_sound: e.nama_sound,
    durasi_sound: e.durasi_sound,
    sampul: e.sampul,
    dibuat_at: e.dibuat_at,
    ringkas: `${e.pola.adegan.length} adegan · ${k} ketukan · ${String(Math.round(e.pola.bpm * 10) / 10).replace('.', ',')} ketukan per menit`,
  };
}

/** Daftar untuk tampilan: "Pola 4-4-4 (lama)" paling atas, lalu pola tersimpan brand ini (terbaru dulu). */
export async function daftarPola(ws: Workspace, brandId: string): Promise<{ daftar: PolaDaftarItem[]; revision: number }> {
  const f = await readPolaSimpan(ws, brandId);
  return { daftar: [lamaItem(), ...[...f.pola].sort((a, b) => b.dibuat_at - a.dibuat_at).map(tampilPola)], revision: f.revision };
}

/** Satu pola tersimpan (bukan yang bawaan) untuk dipakai server (mis. memulai Ganti Outfit dari pola ini). */
export async function bacaPolaTersimpan(ws: Workspace, brandId: string, id: string): Promise<PolaTersimpan> {
  if (id === POLA_LAMA_444.id) bad('Pola 4-4-4 (lama) memakai jalur Ganti Outfit lama; tidak ada pola ketukan untuk dibaca');
  const e = (await readPolaSimpan(ws, brandId)).pola.find((p) => p.id === id);
  if (!e) throw new StorageError('NOT_FOUND', 'Pola tersimpan tidak ditemukan', { id });
  return e;
}

/**
 * Pastikan satu media ada di media bersama (dipakai pola tersimpan): media proyek disalin ke media
 * bersama (satu salinan per isi berkas, dedup lewat hash), media bersama dipakai apa adanya.
 */
export async function jadikanMediaBersama(ws: Workspace, r: MediaRef): Promise<{ ref: MediaRef; nama: string; durasi: number | null }> {
  const reg = await loadRegistry(ws);
  const v = reg.versions[r.version_id];
  const m = reg.media[r.media_id];
  if (!v || !m || v.media_id !== r.media_id || v.lifecycle !== 'active') bad('Media tidak dikenal atau sudah dibuang');
  const durasi = typeof v!.probe?.duration_ms === 'number' ? Math.round(v!.probe.duration_ms) / 1000 : null;
  if (m!.scope.kind === 'shared') return { ref: { media_id: r.media_id, version_id: r.version_id }, nama: v!.original_name, durasi };
  const rel = await ws.blobs.resolve(v!.rel_path, MEDIA_AREAS);
  const res = await ws.blobs.withLocalFile(rel, (abs) => salinKeBersama(ws, abs, m!.display_name));
  return { ref: res, nama: v!.original_name, durasi };
}

/**
 * Salin satu berkas (boleh di dalam workspace) ke media bersama lewat berkas sementara di luar
 * workspace (impor menolak sumber di dalam workspace). Isi yang sama dipakai ulang (dedup hash).
 */
export async function salinKeBersama(ws: Workspace, abs: string, displayName: string): Promise<MediaRef> {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-pola-'));
  try {
    const dest = path.join(tmp, path.basename(abs).replace(/[^\w.\- ()]/g, '_') || 'media');
    await fsp.copyFile(abs, dest);
    const res = await importMedia(ws, { sourcePath: dest, scope: { kind: 'shared' }, display_name: displayName, actor: 'user' });
    return { media_id: res.media.media_id, version_id: res.version.version_id };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  }
}

async function cekMediaBersama(ws: Workspace, r: MediaRef, what: string): Promise<void> {
  const reg = await loadRegistry(ws);
  const v = reg.versions[r.version_id];
  const m = reg.media[r.media_id];
  if (!v || !m || v.media_id !== r.media_id || v.lifecycle !== 'active') bad(`${what} tidak dikenal atau sudah dibuang`);
  if (m!.scope.kind !== 'shared') bad(`${what} harus media bersama`);
}

export interface SimpanInput {
  nama: unknown;
  catatan?: unknown;
  pola: Pola;
  sound: MediaRef;
  sampul?: MediaRef | null;
  dari_job?: { project_id: string; job_id: string } | null;
}

/** Cek murah (nama teks + unik, batas 30, revisi) tanpa menyalin apa pun; dipakai sebelum sound/sampul disalin ke media bersama. */
function cekSimpan(cur: PolaSimpanFile, nama: string, expectedRevision: unknown): void {
  if (expectedRevision !== cur.revision) throw new StorageError('CONFLICT', 'Pola tersimpan sudah diubah orang lain; muat ulang dulu', { revision: cur.revision });
  if (cur.pola.length >= POLA_SIMPAN_LIMITS.pola) bad(`Maksimal ${POLA_SIMPAN_LIMITS.pola} pola tersimpan per brand; hapus yang tidak dipakai dulu`);
  if (kunciNama(nama) === kunciNama(POLA_LAMA_444.nama) || cur.pola.some((p) => kunciNama(p.nama) === kunciNama(nama))) bad(`Nama pola "${nama}" sudah dipakai di brand ini`);
}

/**
 * Pengecekan awal permintaan simpan (tanpa efek samping): brand ada, nama sah dan belum dipakai, batas 30, revisi cocok.
 * Rute memanggil ini SEBELUM menyalin sampul; `simpanPola` mengecek ulang di dalam kunci.
 */
export async function cekSimpanPola(ws: Workspace, brandId: string, nama: unknown, expectedRevision: unknown): Promise<void> {
  if (!isSafeId(brandId)) bad('Brand tidak dikenal: muat ulang halaman');
  await readBrand(ws, brandId);
  cekSimpan(await readPolaSimpan(ws, brandId), teks(nama, 'Nama pola', POLA_SIMPAN_LIMITS.nama, true), expectedRevision);
}

/** Simpan pola baru untuk satu brand (kunci revisi; nama unik; maksimal 30). */
export async function simpanPola(ws: Workspace, brandId: string, input: SimpanInput, expectedRevision: unknown): Promise<{ entri: PolaTersimpan; file: PolaSimpanFile }> {
  if (!isSafeId(brandId)) bad('Brand tidak dikenal: muat ulang halaman');
  await readBrand(ws, brandId); // brand harus ada
  const nama = teks(input.nama, 'Nama pola', POLA_SIMPAN_LIMITS.nama, true);
  const catatan = teks(input.catatan, 'Catatan', POLA_SIMPAN_LIMITS.catatan, false);
  const pola = validatePola(input.pola);
  // Tolak dulu sebelum menyalin apa pun ke media bersama (permintaan yang ditolak tidak boleh meninggalkan salinan yatim).
  cekSimpan(await readPolaSimpan(ws, brandId), nama, expectedRevision);
  // Sound & sampul masuk media bersama dulu (impor mengambil kunci sendiri, jadi di luar kunci ini).
  const snd = await jadikanMediaBersama(ws, input.sound);
  const sampul = input.sampul ? (await jadikanMediaBersama(ws, input.sampul)).ref : null;
  return withWorkspaceLock(ws, 'pola.save', async () => {
    const cur = await readPolaSimpan(ws, brandId);
    cekSimpan(cur, nama, expectedRevision);
    await cekMediaBersama(ws, snd.ref, 'Sound pola');
    if (sampul) await cekMediaBersama(ws, sampul, 'Sampul pola');
    const entri: PolaTersimpan = {
      id: idDariNama(nama, new Set(cur.pola.map((p) => p.id))),
      nama,
      catatan,
      pola,
      sound: snd.ref,
      nama_sound: teks(snd.nama, 'nama sound', POLA_SIMPAN_LIMITS.namaSound, false),
      durasi_sound: snd.durasi,
      sampul,
      dari_job: input.dari_job ?? null,
      dibuat_at: ws.clock.now(),
      dibuat_oleh: 'user',
    };
    const next: PolaSimpanFile = { schema: 'beatspot-pola-simpan/1', brand_id: brandId, revision: cur.revision + 1, updated_at: ws.clock.now(), pola: [...cur.pola, validateEntry(entri, cur.pola.length)] };
    await fsp.mkdir(dir(ws), { recursive: true });
    await writeJsonAtomic(file(ws, brandId), next);
    await audit(ws, { op: 'pola.save', actor: 'user', outcome: 'ok', brand_id: brandId, pola_id: entri.id, adegan: pola.adegan.length });
    return { entri, file: next };
  });
}

export interface UbahPolaInput {
  nama?: unknown;
  catatan?: unknown;
  ubah?: PolaUbah;
}

/** Ganti nama / catatan dan / atau ubah pola (geser, hapus, tambah adegan) pola tersimpan. */
export async function ubahPolaTersimpan(ws: Workspace, brandId: string, id: string, input: UbahPolaInput, expectedRevision: unknown): Promise<{ entri: PolaTersimpan; file: PolaSimpanFile; peringatan: string[] }> {
  if (!isSafeId(brandId)) bad('Brand tidak dikenal: muat ulang halaman');
  if (id === POLA_LAMA_444.id) bad('Pola 4-4-4 (lama) adalah pola bawaan dan tidak bisa diubah');
  return withWorkspaceLock(ws, 'pola.save', async () => {
    const cur = await readPolaSimpan(ws, brandId);
    if (expectedRevision !== cur.revision) throw new StorageError('CONFLICT', 'Pola tersimpan sudah diubah orang lain; muat ulang dulu', { revision: cur.revision });
    const i = cur.pola.findIndex((p) => p.id === id);
    if (i < 0) throw new StorageError('NOT_FOUND', 'Pola tersimpan tidak ditemukan', { id });
    const lama = cur.pola[i]!;
    const nama = input.nama === undefined ? lama.nama : teks(input.nama, 'Nama pola', POLA_SIMPAN_LIMITS.nama, true);
    const catatan = input.catatan === undefined ? lama.catatan : teks(input.catatan, 'Catatan', POLA_SIMPAN_LIMITS.catatan, false);
    if (kunciNama(nama) === kunciNama(POLA_LAMA_444.nama) || cur.pola.some((p, j) => j !== i && kunciNama(p.nama) === kunciNama(nama))) bad(`Nama pola "${nama}" sudah dipakai di brand ini`);
    const hasil = input.ubah ? terapkanUbah(lama.pola, input.ubah, { durasi_sound: lama.durasi_sound }) : { pola: lama.pola, peringatan: [] as string[] };
    const entri: PolaTersimpan = { ...lama, nama, catatan, pola: hasil.pola };
    const list = [...cur.pola];
    list[i] = validateEntry(entri, i);
    const next: PolaSimpanFile = { schema: 'beatspot-pola-simpan/1', brand_id: brandId, revision: cur.revision + 1, updated_at: ws.clock.now(), pola: list };
    await writeJsonAtomic(file(ws, brandId), next);
    await audit(ws, { op: 'pola.ubah', actor: 'user', outcome: 'ok', brand_id: brandId, pola_id: id });
    return { entri: list[i]!, file: next, peringatan: hasil.peringatan };
  });
}

export async function hapusPolaTersimpan(ws: Workspace, brandId: string, id: string, expectedRevision: unknown): Promise<PolaSimpanFile> {
  if (!isSafeId(brandId)) bad('Brand tidak dikenal: muat ulang halaman');
  if (id === POLA_LAMA_444.id) bad('Pola 4-4-4 (lama) adalah pola bawaan dan tidak bisa dihapus');
  return withWorkspaceLock(ws, 'pola.save', async () => {
    const cur = await readPolaSimpan(ws, brandId);
    if (expectedRevision !== cur.revision) throw new StorageError('CONFLICT', 'Pola tersimpan sudah diubah orang lain; muat ulang dulu', { revision: cur.revision });
    if (!cur.pola.some((p) => p.id === id)) throw new StorageError('NOT_FOUND', 'Pola tersimpan tidak ditemukan', { id });
    const next: PolaSimpanFile = { schema: 'beatspot-pola-simpan/1', brand_id: brandId, revision: cur.revision + 1, updated_at: ws.clock.now(), pola: cur.pola.filter((p) => p.id !== id) };
    await writeJsonAtomic(file(ws, brandId), next);
    await audit(ws, { op: 'pola.hapus', actor: 'user', outcome: 'ok', brand_id: brandId, pola_id: id });
    return next;
  });
}

/** Semua file pola tersimpan (untuk sidik indeks dependensi). */
export async function polaFiles(ws: Workspace): Promise<string[]> {
  const names = await fsp.readdir(dir(ws)).catch(() => [] as string[]);
  return names.filter((n) => /^[A-Za-z0-9_-]+\.json$/.test(n)).sort().map((n) => path.join(dir(ws), n));
}

/** Sound dan sampul yang dirujuk semua pola tersimpan (holder Auto Trash). */
export async function polaReferences(ws: Workspace): Promise<{ brand_id: string; ref: MediaRef; detail: string }[]> {
  const out: { brand_id: string; ref: MediaRef; detail: string }[] = [];
  for (const f of await polaFiles(ws)) {
    const k = await readJson(f, validateStored);
    for (const p of k.pola) {
      out.push({ brand_id: k.brand_id, ref: p.sound, detail: `${p.nama} (sound)` });
      if (p.sampul) out.push({ brand_id: k.brand_id, ref: p.sampul, detail: `${p.nama} (sampul)` });
    }
  }
  return out;
}
