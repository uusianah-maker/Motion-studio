/**
 * Batch Remix library (audit yuki 14 Nov, fitur 2 + 4 + 5). Read-only views of the engine's own
 * `konten/` folder, and the team's shot exclusions (kept on the APP side, sent to the engine as
 * `kecualikan_shot` in job.json — the app never writes into the engine's folder).
 *
 *  - `engine daftar_batch`  → stdout `{schema: 'daftar-batch/1', batch: [...]}` (pipeline/batch/daftar.py)
 *  - `konten/2-dipisah/<batch>/shots.json` → Shot Library (labels per shot, engine-made thumbnails)
 *  - `<ws>/.motionstudio/engine-batch/<batch>.json` → shots the team excluded
 *
 * Nothing here returns a local path to the browser.
 */
import fsp from 'node:fs/promises';
import { lowerPriority } from './priority.js';
import path from 'node:path';
import { audit } from './audit.js';
import { type EngineConfig, type Spawner, engineCode, engineEnv, isBatchName, killTree, scrubPaths } from './engine.js';
import { StorageError } from './errors.js';
import { writeJsonAtomic } from './jsonStore.js';
import { isInside } from './paths.js';
import { type Workspace, LAYOUT } from './workspace.js';
import { spawn } from 'node:child_process';

export { isBatchName };
const SHOT = /^[A-Za-z0-9_.#:@-]{1,80}$/;
export const isShotId = (x: unknown): x is string => typeof x === 'string' && SHOT.test(x);
export const MAX_SHOTS = 5000;
/** Contract §9: `kecualikan_shot` holds at most 500 ids. */
export const MAX_EXCLUDED = 500;

const bad = (msg: string): never => {
  throw new StorageError('EDIT_INVALID', msg);
};

// ------------------------------------------------------------------ engine daftar_batch

export interface EngineBatchInfo {
  batch: string;
  /** Videos uploaded (konten/1-upload/<batch>). */
  upload: number;
  /** Silent videos after Pisah Audio. */
  footage: number;
  vo: number;
  musik: number;
  dipisah: boolean;
  dipisah_pada: number | null;
  shot_library: boolean;
  jumlah_shot: number;
  /** Usable as the picture batch (footage + Shot Library). */
  siap_batch: boolean;
  /** Waktu terakhir folder batch berubah (epoch ms); daftar dari engine sudah terurut dengannya, terbaru di atas. */
  diubah_pada: number | null;
  /** shots.json ada tetapi tidak terbaca (proses terputus): tidak siap dipakai, unggah ulang videonya. */
  pustaka_rusak: boolean;
  /** Jumlah potongan yang sudah dicek gambar diam; null = belum ada Shot Library. */
  beku_dicek: number | null;
  /** Kalimat biasa untuk pemakai (pustaka rusak / lama / belum dicek / video belum dianalisa); tampilkan apa adanya. */
  peringatan: string[];
}

const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** Parse the engine's `daftar_batch` output (untrusted). */
export function parseBatchList(stdout: string): EngineBatchInfo[] {
  const text = stdout.trim();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    const last = text.split('\n').filter((l) => l.trim().startsWith('{') || l.trim().startsWith('[')).pop();
    try {
      data = last ? JSON.parse(last) : null;
    } catch {
      data = null;
    }
  }
  const list = Array.isArray(data) ? data : Array.isArray((data as { batch?: unknown })?.batch) ? (data as { batch: unknown[] }).batch : null;
  if (!list) throw new StorageError('PRECONDITION', 'Jawaban daftar_batch dari mesin tidak bisa dibaca');
  const out: EngineBatchInfo[] = [];
  for (const r of list.slice(0, 500) as Record<string, unknown>[]) {
    if (!r || !isBatchName(r.batch)) continue;
    const footage = int(r.footage);
    const lib = r.shot_library === true;
    out.push({
      batch: r.batch,
      upload: int(r.upload),
      footage,
      vo: int(r.vo),
      musik: int(r.musik),
      dipisah: typeof r.dipisah === 'boolean' ? r.dipisah : footage > 0,
      dipisah_pada: typeof r.dipisah_pada === 'number' && Number.isFinite(r.dipisah_pada) ? r.dipisah_pada : null,
      shot_library: lib,
      jumlah_shot: int(r.jumlah_shot),
      siap_batch: (typeof r.siap_batch === 'boolean' ? r.siap_batch : footage > 0 && lib) && r.pustaka_rusak !== true,
      diubah_pada: typeof r.diubah_pada === 'number' && Number.isFinite(r.diubah_pada) ? r.diubah_pada : null,
      pustaka_rusak: r.pustaka_rusak === true,
      beku_dicek: typeof r.beku_dicek === 'number' && Number.isFinite(r.beku_dicek) && r.beku_dicek >= 0 ? Math.floor(r.beku_dicek) : null,
      peringatan: (Array.isArray(r.peringatan) ? r.peringatan : []).filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => scrubPaths(t).slice(0, 300)).slice(0, 10),
    });
  }
  return out;
}

/**
 * Run a short read-only engine command (`engine daftar_batch`) and return its stdout. Same
 * interpreter, cwd and env allowlist as a job; killed after `timeout_ms`.
 */
export async function runEngineQuery(cfg: EngineConfig, command: 'daftar_batch', opts: { spawnImpl?: Spawner; timeout_ms?: number } = {}): Promise<string> {
  const MAX = 2 * 1024 * 1024;
  return new Promise<string>((resolve, reject) => {
    let out = '';
    let err = '';
    let child: ReturnType<Spawner>;
    try {
      child = (opts.spawnImpl ?? spawn)(cfg.command, [cfg.script, command], { cwd: cfg.root, windowsHide: true, env: engineEnv(process.env, cfg) });
      lowerPriority(child);
    } catch (e) {
      reject(new StorageError('PRECONDITION', `Mesin tidak bisa dijalankan: ${scrubPaths(String(e)).slice(0, 200)}`));
      return;
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, opts.timeout_ms ?? 60_000);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (c: string) => {
      if (out.length < MAX) out += c;
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (c: string) => {
      err = (err + c).slice(-2000);
    });
    child.on('error', (e) => {
      err += String(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new StorageError('PRECONDITION', `Mesin tidak menjawab ${command} (waktu habis)`));
      else if (code !== 0) {
        const tail = scrubPaths(err.trim().split('\n').slice(-1)[0] ?? '').slice(0, 200);
        reject(new StorageError('PRECONDITION', `Mesin belum mendukung ${command}${tail ? ` (${tail})` : ''}`));
      } else resolve(out);
    });
  });
}

export async function listEngineBatches(cfg: EngineConfig, opts: { spawnImpl?: Spawner; timeout_ms?: number } = {}): Promise<EngineBatchInfo[]> {
  return parseBatchList(await runEngineQuery(cfg, 'daftar_batch', opts));
}

// ------------------------------------------------------------------ Shot Library (read-only)

export type ShotLabel = string | number | boolean;
export interface LibraryShot {
  id: string;
  footage: string;
  dari: number;
  sampai: number;
  /** Labels as the engine wrote them, with the team's engine-side `koreksi` applied. */
  label: Record<string, ShotLabel>;
  tag: string[];
  /** Words spoken in the shot (Whisper), if any. */
  ucapan: string | null;
  /** Text burnt into the picture (OCR). */
  teks: string[];
  thumb: boolean;
  koreksi: boolean;
}
export interface ShotLibrary {
  batch: string;
  footage: { id: string; durasi: number | null }[];
  shots: LibraryShot[];
}

const NOT_LABEL = new Set(['id', 'footage', 'dari', 'sampai', 'thumb', 'koreksi', 'teks', 'wajah', 'ucapan', 'tag', 'video', 'path']);
const labelOf = (v: unknown): ShotLabel | undefined =>
  typeof v === 'boolean' ? v : typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : typeof v === 'string' && v.length <= 40 && !/[\\/]/.test(v) ? v : undefined;

/** `<root>/konten/2-dipisah/<batch>`, real path, inside the engine folder. */
async function batchDir(cfg: EngineConfig, batch: string): Promise<string> {
  if (!isBatchName(batch)) bad('nama batch tidak valid');
  const rootReal = await fsp.realpath(cfg.root).catch(() => cfg.root);
  const real = await fsp.realpath(path.join(cfg.root, 'konten', '2-dipisah', batch)).catch(() => null);
  if (!real || !isInside(rootReal, real)) throw new StorageError('NOT_FOUND', `Batch ${batch} belum dipisah (tidak ada di mesin)`);
  return real;
}

async function readShotsFile(cfg: EngineConfig, batch: string): Promise<{ dir: string; data: Record<string, unknown> }> {
  const dir = await batchDir(cfg, batch);
  let text: string;
  try {
    text = await fsp.readFile(path.join(dir, 'shots.json'), 'utf8');
  } catch {
    throw new StorageError('NOT_FOUND', 'Bahan ini belum dianalisa. Unggah videonya dulu.');
  }
  try {
    return { dir, data: JSON.parse(text) as Record<string, unknown> };
  } catch {
    throw new StorageError('PRECONDITION', 'Daftar potongan bahan ini rusak. Unggah ulang videonya.');
  }
}

/**
 * Batch lama tanpa tanda "gambar diam" (beku): sebelum Susun memakainya, jalankan `beku.py <batch>`
 * sekali (prioritas Idle, maks 2 thread di sisi mesin), hanya untuk video yang belum punya tanda.
 * Tanpa tombol baru. Video yang pemutarnya pernah gagal (`beku_gagal`) tidak diulang tiap Susun.
 * Mengembalikan 'dicek' | 'dilewati' | 'gagal'; tidak pernah melempar (Susun jalan terus dengan peringatan mesin).
 */
export async function cekBekuBatchLama(cfg: EngineConfig, batch: string, opts: { spawnImpl?: Spawner; signal?: AbortSignal; timeout_ms?: number } = {}): Promise<'dicek' | 'dilewati' | 'gagal'> {
  let jumlahPerlu = 0;
  try {
    const { data } = await readShotsFile(cfg, batch);
    const shots = (Array.isArray(data.shots) ? data.shots : []) as Record<string, unknown>[];
    const gagal = new Set((Array.isArray(data.beku_gagal) ? (data.beku_gagal as unknown[]) : []).map(String));
    const perlu = new Set(shots.filter((s) => s && typeof s === 'object' && !('beku' in s) && typeof s.footage === 'string').map((s) => s.footage as string));
    for (const f of gagal) perlu.delete(f);
    if (!perlu.size) return 'dilewati';
    jumlahPerlu = perlu.size;
  } catch {
    return 'dilewati'; // belum ada / rusak: bukan urusan cek ini
  }
  return new Promise<'dicek' | 'gagal'>((resolve) => {
    let child: ReturnType<Spawner>;
    try {
      child = (opts.spawnImpl ?? spawn)(cfg.command, [path.join(engineCode(cfg), 'pipeline', 'batch', 'beku.py'), batch], { cwd: cfg.root, windowsHide: true, env: engineEnv(process.env, cfg) });
      lowerPriority(child, undefined, 'idle');
    } catch {
      resolve('gagal');
      return;
    }
    const timer = setTimeout(() => killTree(child), opts.timeout_ms ?? Math.max(30 * 60_000, jumlahPerlu * 30_000));
    const onAbort = () => killTree(child);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    if (opts.signal?.aborted) onAbort();
    child.stdout?.resume();
    child.stderr?.resume();
    child.on('error', () => {
      clearTimeout(timer);
      resolve('gagal');
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve(code === 0 ? 'dicek' : 'gagal');
    });
  });
}

export async function readShotLibrary(cfg: EngineConfig, batch: string): Promise<ShotLibrary> {
  const { data } = await readShotsFile(cfg, batch);
  const rawShots = Array.isArray(data.shots) ? (data.shots as Record<string, unknown>[]) : [];
  const shots: LibraryShot[] = [];
  for (const s of rawShots.slice(0, MAX_SHOTS)) {
    if (!s || !isShotId(s.id) || typeof s.footage !== 'string' || typeof s.dari !== 'number' || typeof s.sampai !== 'number') continue;
    const label: Record<string, ShotLabel> = {};
    for (const [k, v] of Object.entries(s)) {
      if (NOT_LABEL.has(k) || !/^[a-z_]{1,40}$/.test(k)) continue;
      const l = labelOf(v);
      if (l !== undefined) label[k] = l;
    }
    const koreksi = s.koreksi && typeof s.koreksi === 'object' ? (s.koreksi as Record<string, unknown>) : null;
    if (koreksi)
      for (const [k, v] of Object.entries(koreksi)) {
        const l = labelOf(v);
        if (l !== undefined && /^[a-z_]{1,40}$/.test(k)) label[k] = l;
      }
    const teks = Array.isArray(s.teks) ? (s.teks as unknown[]).map((t) => (typeof t === 'string' ? t : (t as { teks?: unknown })?.teks)).filter((t): t is string => typeof t === 'string').map((t) => t.slice(0, 80)).slice(0, 10) : [];
    shots.push({
      id: s.id,
      footage: s.footage.slice(0, 40),
      dari: s.dari,
      sampai: s.sampai,
      label,
      tag: Array.isArray(s.tag) ? (s.tag as unknown[]).filter((t): t is string => typeof t === 'string').map((t) => t.slice(0, 40)).slice(0, 20) : [],
      ucapan: typeof s.ucapan === 'string' && s.ucapan.trim() ? s.ucapan.trim().slice(0, 300) : null,
      teks,
      thumb: typeof s.thumb === 'string' && s.thumb.length > 0,
      koreksi: !!koreksi && Object.keys(koreksi).length > 0,
    });
  }
  const fm = data.footage && typeof data.footage === 'object' ? (data.footage as Record<string, Record<string, unknown>>) : {};
  const footage = Object.entries(fm)
    .filter(([id]) => /^[A-Za-z0-9_.-]{1,40}$/.test(id))
    .slice(0, 1000)
    .map(([id, f]) => ({ id, durasi: typeof f?.durasi === 'number' && Number.isFinite(f.durasi) ? f.durasi : null }));
  return { batch, footage, shots };
}

const THUMB_EXT: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

/** C8: gambar kecil per panggilan (dulu 60, ±2-3 MB sekali kirim). */
export const THUMBS_PER_CALL = 20;
/** Engine-made thumbnails of some shots, as data URLs (≤ 20 per call; each file ≤ 1 MB). */
export async function readShotThumbs(cfg: EngineConfig, batch: string, ids: unknown): Promise<Record<string, string>> {
  if (!Array.isArray(ids) || !ids.every(isShotId)) bad(`Daftar potongan yang diminta tidak sah (1 sampai ${THUMBS_PER_CALL} potongan).`);
  // Halaman lama yang masih terbuka meminta 60: dipotong ke yang pertama, bukan ditolak.
  const { dir, data } = await readShotsFile(cfg, batch);
  const want = new Set((ids as string[]).slice(0, THUMBS_PER_CALL));
  const out: Record<string, string> = {};
  for (const s of (Array.isArray(data.shots) ? data.shots : []) as Record<string, unknown>[]) {
    if (!s || !want.has(s.id as string) || typeof s.thumb !== 'string') continue;
    const abs = path.isAbsolute(s.thumb) ? s.thumb : path.join(cfg.root, s.thumb);
    const real = await fsp.realpath(abs).catch(() => null);
    // Only an image file inside this batch's folder: never anything else the engine might point at.
    const mime = real ? THUMB_EXT[path.extname(real).toLowerCase()] : undefined;
    if (!real || !mime || !isInside(dir, real)) continue;
    const st = await fsp.stat(real).catch(() => null);
    if (!st?.isFile() || st.size > 1024 * 1024) continue;
    out[s.id as string] = `data:${mime};base64,${(await fsp.readFile(real)).toString('base64')}`;
  }
  return out;
}

// ------------------------------------------------------------------ shot exclusions + claim tags (app side)

/**
 * Claims a shot can SHOW (Des 2026, footage follows the VO). Same ids as the engine's
 * `pipeline/batch/klaim.py` KLAIM_IDS; the web app keeps a mirror list with Indonesian labels.
 */
export const KLAIM_IDS = ['anti_kusut', 'adem', 'melar', 'jatuh_flowy', 'tebal_tidak_nerawang', 'high_waist', 'saku', 'warna', 'ukuran', 'styling', 'cta', 'harga'] as const;
export type KlaimId = (typeof KLAIM_IDS)[number];
const KLAIM_RE = /^[a-z_]{1,40}$/;
const KLAIM_SET: ReadonlySet<string> = new Set(KLAIM_IDS);
export const isKlaimId = (x: unknown): x is KlaimId => typeof x === 'string' && KLAIM_RE.test(x) && KLAIM_SET.has(x);
/** At most this many shots carry an owner tag per batch (same cap as the engine's MAKS_KOREKSI). */
export const MAX_TAGGED = MAX_SHOTS;

/**
 * The owner's claim tags for one shot. `klaim: []` is a real answer ("this shot demonstrates
 * nothing") and REPLACES the engine's spoken-word guess; a shot with no entry keeps the guess.
 */
export interface ShotTag {
  klaim: KlaimId[];
  sumber: 'owner';
  updated_at: number;
}
/** What the engine gets in job.json (contract: `koreksi_shot`). */
export type KoreksiShot = Record<string, { klaim: KlaimId[]; sumber: 'owner' }>;

interface ShotStore {
  shots: string[];
  tag: Record<string, ShotTag>;
}

/**
 * `<ws>/.motionstudio/engine-batch/<batch>.json`:
 *  - `shot-kecuali/1`: `{shots}` (excluded ids);
 *  - `shot-kecuali/2`: `{shots, tag: {<shot id>: {klaim, sumber:'owner', updated_at}}}`.
 * Both are read; every write is v2 and keeps the other half of the file.
 */
const exclFile = (ws: Workspace, batch: string) => {
  if (!isBatchName(batch)) bad('nama batch tidak valid');
  return path.join(ws.root, LAYOUT.meta, 'engine-batch', `${batch}.json`);
};

const cleanKlaim = (v: unknown): KlaimId[] | null => (Array.isArray(v) ? [...new Set(v.filter(isKlaimId))].sort() : null);

async function readStore(ws: Workspace, batch: string, salinBilaRusak = false): Promise<ShotStore> {
  const file = exclFile(ws, batch);
  let d: { shots?: unknown; tag?: unknown };
  let teks: string;
  try {
    teks = await fsp.readFile(file, 'utf8');
  } catch {
    return { shots: [], tag: {} }; // belum ada
  }
  try {
    d = JSON.parse(teks) as typeof d;
  } catch {
    // C5: file rusak jangan hilang diam-diam saat tulisan berikutnya menimpanya: simpan salinannya dulu.
    // Hanya di jalur tulis (satu kali sebelum ditimpa), bukan tiap baca, supaya salinan tidak menumpuk.
    if (salinBilaRusak) await fsp.copyFile(file, `${file}.rusak-${Date.now()}`).catch(() => undefined);
    return { shots: [], tag: {} };
  }
  const shots = Array.isArray(d?.shots) ? d.shots.filter(isShotId).slice(0, MAX_EXCLUDED) : [];
  const tag: Record<string, ShotTag> = {};
  if (d?.tag && typeof d.tag === 'object' && !Array.isArray(d.tag)) {
    let n = 0;
    for (const [id, t] of Object.entries(d.tag as Record<string, unknown>)) {
      if (n >= MAX_TAGGED) break;
      const o = t as { klaim?: unknown; updated_at?: unknown } | null;
      const klaim = isShotId(id) && o && typeof o === 'object' ? cleanKlaim(o.klaim) : null;
      if (!klaim) continue; // a broken entry is dropped, never guessed
      tag[id] = { klaim, sumber: 'owner', updated_at: typeof o!.updated_at === 'number' && Number.isFinite(o!.updated_at) ? o!.updated_at : 0 };
      n++;
    }
  }
  return { shots, tag };
}

// One writer at a time per file: exclusions and tags share it (read-modify-write).
const writing = new Map<string, Promise<unknown>>();
async function updateStore<T>(ws: Workspace, batch: string, fn: (s: ShotStore) => T | Promise<T>): Promise<T> {
  const file = exclFile(ws, batch);
  const prev = writing.get(file) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(async () => {
    const s = await readStore(ws, batch, true);
    const out = await fn(s);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await writeJsonAtomic(file, { schema: 'shot-kecuali/2', batch, shots: s.shots, tag: s.tag, updated_at: ws.clock.now() });
    return out;
  });
  writing.set(file, run);
  try {
    return await run;
  } finally {
    if (writing.get(file) === run) writing.delete(file);
  }
}

export async function readShotExclusions(ws: Workspace, batch: string): Promise<string[]> {
  return (await readStore(ws, batch)).shots;
}

/**
 * Change the batch's excluded shots (ids are not checked against shots.json: a re-run may renumber).
 *  - `shots`: the whole list (replaces; as before);
 *  - `tambah` / `hapus` (C5): only what this person changed, applied to the CURRENT list inside the
 *    file lock, so two people editing at once never wipe each other's choices. Not together with `shots`.
 */
export async function setShotExclusions(ws: Workspace, input: { batch: string; shots?: unknown; tambah?: unknown; hapus?: unknown; actor: 'user' }): Promise<string[]> {
  exclFile(ws, input.batch);
  const ids = (v: unknown): string[] => {
    if (!Array.isArray(v) || !v.every(isShotId)) bad('Daftar potongan tidak sah.');
    return [...new Set(v as string[])];
  };
  const delta = input.tambah !== undefined || input.hapus !== undefined;
  if (delta && input.shots !== undefined) bad('Kirim seluruh daftar, atau hanya perubahannya, jangan keduanya.');
  if (!delta) {
    const shots = ids(input.shots).sort();
    if (shots.length > MAX_EXCLUDED) bad(`Maksimal ${MAX_EXCLUDED} potongan yang boleh dikecualikan per batch`);
    await updateStore(ws, input.batch, (s) => {
      s.shots = shots;
    });
    await audit(ws, { op: 'engine.shot_exclude', actor: input.actor, outcome: 'ok', batch: input.batch, shots: shots.length });
    return shots;
  }
  const tambah = input.tambah === undefined ? [] : ids(input.tambah);
  const hapus = input.hapus === undefined ? [] : ids(input.hapus);
  const now = await updateStore(ws, input.batch, (s) => {
    const set = new Set(s.shots);
    for (const id of tambah) set.add(id);
    for (const id of hapus) set.delete(id);
    const next = [...set].sort();
    if (next.length > MAX_EXCLUDED) bad(`Maksimal ${MAX_EXCLUDED} potongan yang boleh dikecualikan per batch`);
    s.shots = next;
    return next;
  });
  await audit(ws, { op: 'engine.shot_exclude', actor: input.actor, outcome: 'ok', batch: input.batch, shots: now.length, tambah: tambah.length, hapus: hapus.length });
  return now;
}

/** The owner's claim tags of a batch (`{}` when none). */
export async function readShotTags(ws: Workspace, batch: string): Promise<Record<string, ShotTag>> {
  return (await readStore(ws, batch)).tag;
}

/** job.json `koreksi_shot` from the stored tags (null when the batch has none). */
export async function shotTagsForJob(ws: Workspace, batch: string): Promise<KoreksiShot | null> {
  const tag = await readShotTags(ws, batch);
  const ids = Object.keys(tag).sort();
  if (!ids.length) return null;
  return Object.fromEntries(ids.map((id) => [id, { klaim: tag[id]!.klaim, sumber: 'owner' as const }]));
}

const klaimList = (v: unknown, what: string): KlaimId[] => {
  if (!Array.isArray(v) || v.length > KLAIM_IDS.length * 2 || !v.every((x) => typeof x === 'string' && KLAIM_RE.test(x))) bad(`${what} harus daftar id klaim`);
  const unknown = (v as string[]).filter((x) => !KLAIM_SET.has(x));
  if (unknown.length) bad(`${what}: klaim tidak dikenal ${unknown.slice(0, 5).join(', ')}`);
  return [...new Set(v as KlaimId[])].sort();
};

/**
 * Change the owner's claim tags of a batch. Two shapes (one or both):
 *  - `set: {<shot id>: [klaim…] | null}`: the exact tags of each shot (`[]` = shows nothing;
 *    `null` = drop the owner tag, back to the engine's own guess);
 *  - `shots: [ids]` with `tambah` and/or `hapus`: add / remove claims on many shots at once
 *    (starting from the shot's owner tag, or none).
 * Returns the batch's full tag map. Ids are not checked against shots.json (a re-run may renumber).
 */
export async function setShotTags(
  ws: Workspace,
  input: { batch: string; set?: unknown; shots?: unknown; tambah?: unknown; hapus?: unknown; actor: 'user' },
): Promise<Record<string, ShotTag>> {
  exclFile(ws, input.batch);
  const set: [string, KlaimId[] | null][] = [];
  if (input.set !== undefined) {
    if (!input.set || typeof input.set !== 'object' || Array.isArray(input.set)) bad('set harus objek {id shot: [klaim] | null}');
    const entries = Object.entries(input.set as Record<string, unknown>);
    if (entries.length > MAX_TAGGED) bad(`Maksimal ${MAX_TAGGED} potongan sekali ubah`);
    for (const [id, v] of entries) {
      if (!isShotId(id)) bad('set: id shot tidak valid');
      set.push([id, v === null ? null : klaimList(v, `set.${id}`)]);
    }
  }
  let bulk: { ids: string[]; tambah: KlaimId[]; hapus: KlaimId[] } | null = null;
  if (input.shots !== undefined || input.tambah !== undefined || input.hapus !== undefined) {
    if (!Array.isArray(input.shots) || !input.shots.length || input.shots.length > MAX_TAGGED || !input.shots.every(isShotId)) bad(`shots harus daftar 1–${MAX_TAGGED} id shot`);
    const tambah = input.tambah === undefined ? [] : klaimList(input.tambah, 'tambah');
    const hapus = input.hapus === undefined ? [] : klaimList(input.hapus, 'hapus');
    if (!tambah.length && !hapus.length) bad('tambah atau hapus wajib diisi');
    bulk = { ids: [...new Set(input.shots as string[])], tambah, hapus };
  }
  if (!set.length && !bulk) bad('Tidak ada tag yang diubah');
  let changed = 0;
  const tag = await updateStore(ws, input.batch, (s) => {
    const now = ws.clock.now();
    const next = { ...s.tag };
    for (const [id, klaim] of set) {
      if (klaim === null) delete next[id];
      else next[id] = { klaim, sumber: 'owner', updated_at: now };
      changed++;
    }
    if (bulk)
      for (const id of bulk.ids) {
        const cur = new Set<KlaimId>(next[id]?.klaim ?? []);
        for (const k of bulk.tambah) cur.add(k);
        for (const k of bulk.hapus) cur.delete(k);
        next[id] = { klaim: [...cur].sort(), sumber: 'owner', updated_at: now };
        changed++;
      }
    if (Object.keys(next).length > MAX_TAGGED) bad(`Maksimal ${MAX_TAGGED} potongan bertanda per batch`);
    s.tag = next;
    return next;
  });
  await audit(ws, { op: 'engine.shot_tag', actor: input.actor, outcome: 'ok', batch: input.batch, shots: changed, tagged: Object.keys(tag).length });
  return tag;
}
