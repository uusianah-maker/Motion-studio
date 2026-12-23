/**
 * Motion Transfer v2 — STORAGE HELPERS shared by every module (frozen; integrator only).
 *
 * Where things live (DESAIN-TEKNIS.md §3):
 *   <ws>/.motionstudio/mt2/brand/<brand_id>/karakter/<karakter_id>/karakter.json + img/*.img
 *   <ws>/.motionstudio/mt2/brand/<brand_id>/lokasi/lokasi.json + img/<lokasi_id>.img
 *   <ws>/.motionstudio/mt2/brand/<brand_id>/keputusan.jsonl
 *   <ws>/PROJECTS/<project_id>/03_PROJECT/mt2/{proyek,produk,musik,variasi,adegan,potongan,qc,hasil}.json
 *                                            + produk/ adegan/ klip/ hasil/ musik.m4a keputusan.jsonl
 *
 * ONE WRITER PER JSON FILE (see PENULIS): any module may read any file through the `baca*` helpers,
 * but only the owning module writes it (with `ubahJson`). Pictures are stored without extension
 * (`.img`); the type is sniffed from the bytes when served.
 */
import { createReadStream, promises as fsp } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import os from 'node:os';
import type { Workspace } from '../core.js';
// Not re-exported by the core index; same built module the index uses (like routes.ts).
import { LAYOUT, projectRel } from '../../../../packages/core/dist/storage/workspace.js';
import { ApiError } from '../errors.js';
import { sendBytes } from '../stream.js';
import { ffmpegBin } from '../../../../packages/core/dist/storage/ffmpeg.js';
import { lowerPriority } from '../../../../packages/core/dist/storage/priority.js';
import type {
  ArahBadan,
  Mt2CatatanKeputusan,
  Mt2GambarAdegan,
  Mt2Hasil,
  Mt2Karakter,
  Mt2Keputusan,
  Mt2Musik,
  Mt2Potongan,
  Mt2Produk,
  Mt2ProyekInti,
  Mt2PustakaLokasi,
  Mt2Qc,
  Mt2Variasi,
  SudutMuka,
} from './kontrak.js';

// ------------------------------------------------------------------ ids

/** Same shape as core ids / route params (safe folder names). New MT2 ids are lowercase. */
export const MT2_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
/** Throws 400 when `x` is not a safe id (brand / karakter / lokasi / produk). */
export function cekId(x: unknown, apa: string): string {
  if (typeof x !== 'string' || !MT2_ID_RE.test(x) || WIN_RESERVED.test(x)) throw new ApiError(400, 'BAD_REQUEST', `${apa} tidak valid`);
  return x;
}
/** Fresh id with a readable prefix, e.g. baruId('k') → "k-lq3x9f-a1b2". */
export const baruId = (awalan: string, now: number = Date.now()): string => `${awalan}-${now.toString(36)}-${randomBytes(2).toString('hex')}`;

// ------------------------------------------------------------------ paths

const mt2Meta = (ws: Workspace) => path.join(ws.root, LAYOUT.meta, 'mt2');
export const dirBrand = (ws: Workspace, brandId: string) => path.join(mt2Meta(ws), 'brand', cekId(brandId, 'brand_id'));
export const dirKarakter = (ws: Workspace, brandId: string, karakterId: string) => path.join(dirBrand(ws, brandId), 'karakter', cekId(karakterId, 'karakter_id'));
export const fileKarakter = (ws: Workspace, brandId: string, karakterId: string) => path.join(dirKarakter(ws, brandId, karakterId), 'karakter.json');
/** bagian 'asli' = the uploaded face photo (sudut ignored). */
export const gambarKarakterPath = (ws: Workspace, brandId: string, karakterId: string, bagian: 'asli' | 'muka' | 'badan', sudut?: SudutMuka | ArahBadan) =>
  path.join(dirKarakter(ws, brandId, karakterId), 'img', bagian === 'asli' ? 'asli.img' : `${bagian}-${sudut}.img`);
export const dirLokasi = (ws: Workspace, brandId: string) => path.join(dirBrand(ws, brandId), 'lokasi');
export const fileLokasi = (ws: Workspace, brandId: string) => path.join(dirLokasi(ws, brandId), 'lokasi.json');
export const gambarLokasiPath = (ws: Workspace, brandId: string, lokasiId: string) => path.join(dirLokasi(ws, brandId), 'img', `${cekId(lokasiId, 'lokasi_id')}.img`);

const PID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export function dirProyek(ws: Workspace, projectId: string): string {
  if (!PID_RE.test(projectId)) throw new ApiError(400, 'BAD_REQUEST', 'project_id tidak valid');
  return path.join(ws.root, ...projectRel(projectId, '03_PROJECT').split('/'), 'mt2');
}
/** JSON files of one MT2 project and the ONLY module allowed to write each. */
export const PENULIS = {
  proyek: 'proyek.ts',
  produk: 'produk.ts',
  musik: 'musik.ts',
  variasi: 'variasi.ts',
  adegan: 'adegan.ts',
  potongan: 'gerak.ts',
  qc: 'qc.ts',
  hasil: 'gabung.ts',
} as const;
export type FileProyek = keyof typeof PENULIS;
export const fileProyek = (ws: Workspace, projectId: string, nama: FileProyek) => path.join(dirProyek(ws, projectId), `${nama}.json`);
export const gambarProdukPath = (ws: Workspace, projectId: string, produkId: string) => path.join(dirProyek(ws, projectId), 'produk', `${cekId(produkId, 'produk_id')}.img`);
const cekKunci = (variasiId: string, kunci: string) => {
  if (!/^v\d{1,3}$/.test(variasiId) || !/^a\d{1,3}(-\d{1,3}){0,20}$/.test(kunci)) throw new ApiError(400, 'BAD_REQUEST', 'variasi / adegan tidak valid');
  return `${variasiId}-${kunci}`;
};
export const gambarAdeganPath = (ws: Workspace, projectId: string, variasiId: string, kunci: string) => path.join(dirProyek(ws, projectId), 'adegan', `${cekKunci(variasiId, kunci)}.img`);
export const klipPath = (ws: Workspace, projectId: string, variasiId: string, kunci: string) => path.join(dirProyek(ws, projectId), 'klip', `${cekKunci(variasiId, kunci)}.mp4`);
export const musikPath = (ws: Workspace, projectId: string) => path.join(dirProyek(ws, projectId), 'musik.m4a');
export const hasilPath = (ws: Workspace, projectId: string, variasiId: string) => {
  if (!/^v\d{1,3}$/.test(variasiId)) throw new ApiError(400, 'BAD_REQUEST', 'variasi tidak valid');
  return path.join(dirProyek(ws, projectId), 'hasil', `${variasiId}.mp4`);
};

/**
 * How many projects of a brand use each character / location (counted from every project's own
 * proyek.json, so it is always current). Used to refuse deleting something a project still uses.
 */
export async function pemakaianBrand(ws: Workspace, brandId: string): Promise<{ karakter: Map<string, number>; lokasi: Map<string, number> }> {
  const karakter = new Map<string, number>();
  const lokasi = new Map<string, number>();
  const root = path.dirname(path.dirname(path.dirname(dirProyek(ws, 'x'))));
  for (const id of await fsp.readdir(root).catch(() => [] as string[])) {
    if (!PID_RE.test(id)) continue;
    const inti = await bacaInti(ws, id).catch(() => null);
    if (!inti || inti.brand_id !== brandId) continue;
    // What the project itself names, plus what its active variations really use (they can differ after
    // a location was unticked or the project's character was changed).
    const variasi = (await bacaVariasi(ws, id).catch(() => [] as Mt2Variasi[])).filter((v) => v.aktif);
    const kar = new Set<string>(variasi.map((v) => v.karakter_id));
    if (inti.karakter_id) kar.add(inti.karakter_id);
    const lok = new Set<string>([...inti.lokasi_ids, ...variasi.map((v) => v.lokasi_id)]);
    for (const k of kar) karakter.set(k, (karakter.get(k) ?? 0) + 1);
    for (const l of lok) lokasi.set(l, (lokasi.get(l) ?? 0) + 1);
  }
  return { karakter, lokasi };
}

// ------------------------------------------------------------------ JSON read / write (one writer per file)

/** Read a JSON file; a missing file gives `bawaan` (a fresh copy). A corrupt file is a 500 (fail closed). */
export async function bacaJson<T>(file: string, bawaan: T): Promise<T> {
  let raw: string;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(bawaan);
    throw e;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ApiError(500, 'INTERNAL', `Data Motion Transfer rusak: ${path.basename(file)}`);
  }
}

/** Atomic write (tmp → rename), folders made as needed. */
export async function tulisJson(file: string, data: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 8 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        await fsp.rm(tmp, { force: true }).catch(() => undefined);
        throw e;
      }
      await new Promise((r) => setTimeout(r, 25 * (i + 1)));
    }
  }
}

const kunciFile = new Map<string, Promise<unknown>>();
/**
 * Read-modify-write one JSON file, serialised per file inside this server. `ubah` may mutate the
 * value and/or return a new one; the result is written and returned.
 */
export function ubahJson<T>(file: string, bawaan: T, ubah: (x: T) => T | void | Promise<T | void>): Promise<T> {
  const prev = kunciFile.get(file) ?? Promise.resolve();
  const next = prev.then(async () => {
    const cur = await bacaJson(file, bawaan);
    const out = ((await ubah(cur)) ?? cur) as T;
    await tulisJson(file, out);
    return out;
  });
  const tail = next.catch(() => undefined);
  kunciFile.set(file, tail);
  void tail.then(() => {
    if (kunciFile.get(file) === tail) kunciFile.delete(file);
  });
  return next;
}

const kunciKerja = new Map<string, Promise<unknown>>();
/**
 * Runs `fn` alone per `kunci` (one at a time, in order). Used so that two "Setuju" requests for the same
 * items cannot both pass the "already being made?" check before either has queued its tasks (double payment).
 */
export function kunciSatu<T>(kunci: string, fn: () => Promise<T>): Promise<T> {
  const prev = kunciKerja.get(kunci) ?? Promise.resolve();
  const next = prev.then(fn);
  const tail = next.then(() => undefined, () => undefined);
  kunciKerja.set(kunci, tail);
  void tail.then(() => {
    if (kunciKerja.get(kunci) === tail) kunciKerja.delete(kunci);
  });
  return next;
}

/**
 * "Setuju" check + queueing of the paid tasks, one at a time for the whole server. The daily cap counts
 * approved work that is queued or running, so a second approval must see the tasks of the first one.
 */
export const kunciBiaya = <T>(fn: () => Promise<T>): Promise<T> => kunciSatu('mt2:biaya', fn);

/** Write bytes atomically (pictures, clips). */
export async function simpanBerkas(file: string, bytes: Buffer): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, bytes);
  await fsp.rename(tmp, file);
}

// ------------------------------------------------------------------ typed readers (any module)

export const bacaKarakter = (ws: Workspace, brandId: string, karakterId: string): Promise<Mt2Karakter | null> => bacaJson<Mt2Karakter | null>(fileKarakter(ws, brandId, karakterId), null);
export async function daftarKarakter(ws: Workspace, brandId: string): Promise<Mt2Karakter[]> {
  const dir = path.join(dirBrand(ws, brandId), 'karakter');
  const ids = await fsp.readdir(dir).catch(() => [] as string[]);
  const out: Mt2Karakter[] = [];
  for (const id of ids.filter((x) => MT2_ID_RE.test(x)).sort()) {
    const k = await bacaKarakter(ws, brandId, id);
    if (k) out.push(k);
  }
  return out;
}
export const PUSTAKA_KOSONG = (brandId: string): Mt2PustakaLokasi => ({ schema: 'mt2-lokasi/1', brand_id: brandId, revision: 0, lokasi: [] });
export const bacaPustakaLokasi = (ws: Workspace, brandId: string): Promise<Mt2PustakaLokasi> => bacaJson(fileLokasi(ws, brandId), PUSTAKA_KOSONG(brandId));

export const MUSIK_BAWAAN: Mt2Musik = { pilihan: 'contoh', status: 'kosong', durasi: null, ref: null, alasan: null, diubah_at: null };
/** qc.json: per "v1/a3" the score + decision of one clip VERSION (a new clip version hides older ones). */
export interface Mt2QcEntri {
  versi: number;
  qc: Mt2Qc | null;
  keputusan: Mt2Keputusan;
  catatan: string | null;
  diubah_at: number;
  /** Set while the decision is 'ulang': what it was before the redo was asked, put back if the redo does not finish. */
  dulu?: Mt2Keputusan;
}
export type Mt2QcFile = Record<string, Mt2QcEntri>;

export const bacaInti = (ws: Workspace, projectId: string) => bacaJson<Mt2ProyekInti | null>(fileProyek(ws, projectId, 'proyek'), null);
export const bacaProduk = (ws: Workspace, projectId: string) => bacaJson<Mt2Produk[]>(fileProyek(ws, projectId, 'produk'), []);
export const bacaMusik = (ws: Workspace, projectId: string) => bacaJson<Mt2Musik>(fileProyek(ws, projectId, 'musik'), MUSIK_BAWAAN);
export const bacaVariasi = (ws: Workspace, projectId: string) => bacaJson<Mt2Variasi[]>(fileProyek(ws, projectId, 'variasi'), []);
export const bacaAdegan = (ws: Workspace, projectId: string) => bacaJson<Mt2GambarAdegan[]>(fileProyek(ws, projectId, 'adegan'), []);
export const bacaPotongan = (ws: Workspace, projectId: string) => bacaJson<Mt2Potongan[]>(fileProyek(ws, projectId, 'potongan'), []);
export const bacaQc = (ws: Workspace, projectId: string) => bacaJson<Mt2QcFile>(fileProyek(ws, projectId, 'qc'), {});
export const bacaHasil = (ws: Workspace, projectId: string) => bacaJson<Mt2Hasil[]>(fileProyek(ws, projectId, 'hasil'), []);

/** "v1" + "a3" → "v1/a3" (task `sasaran`, qc.json key). */
export const sasaranItem = (variasiId: string, kunci: string) => `${variasiId}/${kunci}`;

// ------------------------------------------------------------------ decision log (lessons, owner: "koreksi dicatat")

/** Append one correction / decision. Project log when `project_id` is set, else the brand log. */
export async function catatKeputusan(ws: Workspace, c: Omit<Mt2CatatanKeputusan, 'at'> & { at?: number }): Promise<void> {
  const entry: Mt2CatatanKeputusan = { at: c.at ?? Date.now(), oleh: c.oleh, project_id: c.project_id, brand_id: c.brand_id, apa: c.apa, sasaran: c.sasaran, dari: c.dari, jadi: c.jadi, skor: c.skor };
  const file = c.project_id ? path.join(dirProyek(ws, c.project_id), 'keputusan.jsonl') : c.brand_id ? path.join(dirBrand(ws, c.brand_id), 'keputusan.jsonl') : null;
  if (!file) return;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8');
}

// ------------------------------------------------------------------ uploads (raw body, like /api/media/import)

/** Picture type from its first bytes (PNG / JPEG / WebP); null = not a picture we accept. */
export function mimeGambar(b: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const namaDari = (req: IncomingMessage, cadangan: string): string => {
  let raw = String(req.headers['x-file-name'] ?? '');
  try {
    raw = decodeURIComponent(raw);
  } catch {
    raw = '';
  }
  const n = raw.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 80);
  return n || cadangan;
};

/** Read one uploaded picture (body = raw bytes, header x-file-name). 413 when too big, 415 when not PNG/JPEG/WebP. */
export async function bacaUnggahanGambar(req: IncomingMessage, maks: number): Promise<{ bytes: Buffer; mime: string; nama: string }> {
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > maks) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Gambar terlalu besar');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > maks) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Gambar terlalu besar');
    chunks.push(c as Buffer);
  }
  const bytes = Buffer.concat(chunks);
  const mime = mimeGambar(bytes);
  if (!mime) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'File harus gambar PNG, JPG, atau WebP');
  return { bytes, mime, nama: namaDari(req, 'gambar') };
}

/** Stream one uploaded video (MP4/MOV) to a temp file under `tmpDir`. Caller removes `file` when done. */
export async function bacaUnggahanVideo(req: IncomingMessage, tmpDir: string, maks: number): Promise<{ file: string; nama: string; size: number }> {
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > maks) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Video terlalu besar');
  await fsp.mkdir(tmpDir, { recursive: true });
  const file = path.join(tmpDir, `msc-mt2-up-${randomBytes(6).toString('hex')}.mp4`);
  const fh = await fsp.open(file, 'wx');
  let size = 0;
  let head = Buffer.alloc(0);
  try {
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > maks) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Video terlalu besar');
      if (head.length < 12) head = Buffer.concat([head, c as Buffer]).subarray(0, 12);
      await fh.write(c as Buffer);
    }
  } catch (e) {
    await fh.close();
    await fsp.rm(file, { force: true });
    throw e;
  }
  await fh.close();
  if (head.length < 12 || head.toString('latin1', 4, 8) !== 'ftyp') {
    await fsp.rm(file, { force: true });
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'File harus video MP4 atau MOV');
  }
  return { file, nama: namaDari(req, 'video'), size };
}

/** Serve a stored file (picture / clip / audio) with Range support; 404 when missing. */
/**
 * Small preview of a picture for the screen (15 Des: 8 face angles of ~2 MB each took 1–2 minutes to show
 * through the office PC → VPS line). JPEG, at most 512 px wide, made once with ffmpeg at low priority (max 2
 * at a time) and kept in the temp folder keyed by path + size + time. null = cannot make one (original sent).
 */
const KECIL_DIR = path.join(os.tmpdir(), 'msc-mt2-kecil');
const KECIL_MIN_BYTES = 200_000;
let kecilJalan = 0;
const kecilAntre: (() => void)[] = [];
const kecilSlot = async (): Promise<() => void> => {
  if (kecilJalan >= 2) await new Promise<void>((r) => kecilAntre.push(r));
  kecilJalan++;
  return () => {
    kecilJalan--;
    kecilAntre.shift()?.();
  };
};
const kecilSedang = new Map<string, Promise<string | null>>();

export async function gambarKecil(file: string, st: { size: number; mtimeMs: number }, buat: (masuk: string, keluar: string) => Promise<boolean> = buatKecilFfmpeg, dir = KECIL_DIR): Promise<string | null> {
  return salinanSementara(
    file,
    st,
    'jpg',
    async (masuk, keluar) => {
      const lepas = await kecilSlot();
      try {
        return await buat(masuk, keluar);
      } finally {
        lepas();
      }
    },
    dir,
  );
}

/** A derived copy made once and kept in the temp folder, keyed by path + size + time; null = could not be made. */
export async function salinanSementara(file: string, st: { size: number; mtimeMs: number }, akhiran: string, buat: (masuk: string, keluar: string) => Promise<boolean>, dir = KECIL_DIR): Promise<string | null> {
  const kunci = createHash('sha1').update(`${path.resolve(file)}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex');
  const keluar = path.join(dir, `${kunci}.${akhiran}`);
  if ((await fsp.stat(keluar).catch(() => null))?.isFile()) return keluar;
  const lagi = kecilSedang.get(keluar);
  if (lagi) return lagi;
  const kerja = (async () => {
    await fsp.mkdir(dir, { recursive: true });
    const tmp = `${keluar}.${randomBytes(4).toString('hex')}.tmp`;
    const ok = await buat(file, tmp).catch(() => false);
    if (!ok || !(await fsp.stat(tmp).catch(() => null))?.size) {
      await fsp.rm(tmp, { force: true }).catch(() => undefined);
      return null;
    }
    await fsp.rename(tmp, keluar).catch(async () => fsp.rm(tmp, { force: true }).catch(() => undefined));
    return (await fsp.stat(keluar).catch(() => null))?.isFile() ? keluar : null;
  })();
  kecilSedang.set(keluar, kerja);
  try {
    return await kerja;
  } finally {
    kecilSedang.delete(keluar);
  }
}

function buatKecilFfmpeg(masuk: string, keluar: string): Promise<boolean> {
  return new Promise((resolve) => {
    let selesai = false;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-vf', "scale='min(512,iw)':-2", '-q:v', '4', '-f', 'mjpeg', keluar], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    } catch {
      return resolve(false);
    }
    lowerPriority(child);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fin(false);
    }, 30_000);
    const fin = (v: boolean) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(timer);
      resolve(v);
    };
    child.on('error', () => fin(false));
    child.on('close', (code) => fin(code === 0));
    child.stdin!.on('error', () => undefined);
    createReadStream(masuk).on('error', () => child.stdin!.end()).pipe(child.stdin!);
  });
}

export async function kirimBerkas(req: IncomingMessage, res: ServerResponse, file: string, mime?: string): Promise<undefined> {
  const st = await fsp.stat(file).catch(() => null);
  if (!st?.isFile()) throw new ApiError(404, 'NOT_FOUND', 'File tidak ada');
  // ?kecil=1 (pictures on screen): a small JPEG preview instead of the full picture.
  if (!mime && st.size >= KECIL_MIN_BYTES && /[?&]kecil=1(&|$)/.test(req.url ?? '')) {
    const kecil = await gambarKecil(file, st);
    const sk = kecil ? await fsp.stat(kecil).catch(() => null) : null;
    if (kecil && sk?.isFile()) {
      await sendBytes(req, res, { size: sk.size, mime: 'image/jpeg', open: async (r) => createReadStream(kecil, r ? { start: r.start, end: r.end } : {}) });
      return undefined;
    }
  }
  let type = mime;
  if (!type) {
    const fh = await fsp.open(file, 'r');
    const head = Buffer.alloc(16);
    await fh.read(head, 0, 16, 0);
    await fh.close();
    type = mimeGambar(head) ?? 'application/octet-stream';
  }
  await sendBytes(req, res, { size: st.size, mime: type, open: async (r) => createReadStream(file, r ? { start: r.start, end: r.end } : {}) });
  return undefined;
}
