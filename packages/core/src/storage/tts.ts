/**
 * R34 "VO Gen" (owner 16 Nov; KONTRAK-ENGINE §21, engine side by yuki). The app side:
 *  - validates a `tts` engine job (sentences, voice, speed, pause; pronunciation from the Brand Kit);
 *  - on the first read of a finished job, imports the voice over into Media (shared, reusable by every
 *    feature) — the whole take (`gabungan.wav`) as a Brand Kit asset of kind `vo`, every sentence as
 *    its own media — and keeps the sentence/word timings next to it (`.motionstudio/vo/<version>.json`),
 *    so subtitles come from the known text, without Whisper;
 *  - lists the engine's voices.
 * The engine writes only inside its job folder; nothing here trusts a path from it.
 */
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type BrandAsset, readBrandFor, setBrandKit } from './brand.js';
import { type EngineConfig, type EngineJobInput, engineEnv, engineJobDir, killTree, readEngineStatus } from './engine.js';
import { StorageError } from './errors.js';
import { isSafeId } from './ids.js';
import { writeJsonAtomic } from './jsonStore.js';
import { lowerPriority } from './priority.js';
import type { MediaRef } from './project.js';
import { importMedia } from './registry.js';
import { GAYA_LIBRA, GAYA_LIBRA_AWAL, SUARA_BAWAAN, SUARA_LIBRA, TEMPO_LIBRA, type VoIndex, type VoWord, namaKarakter, splitKalimat } from './voText.js';
export { type VoIndex, type VoWord, splitKalimat, voSubtitleOps } from './voText.js';
import { LAYOUT, type Workspace, readProject } from './workspace.js';

export interface TtsSettings {
  kalimat: string[];
  /** `<backend>:<name>`, e.g. `windows:Andika`. */
  suara: string;
  kecepatan: number;
  jeda_ms: number;
  /** §28 reader: andika (Windows, default) | chatterbox (neural, copies the profile's own recording) | libra (§37, own voices, no recording). */
  model?: TtsModel;
  /** §28 speaking style (neural readers only); §37 Libra has its own twelve. */
  gaya?: TtsGaya;
  /** §37 Libra only: pace. No value = normal. */
  tempo?: TtsTempo;
  /** §37 Libra only: which of its own voices (default nina). */
  libra_suara?: TtsLibraSuara;
  /** §28 neural take re-coloured by the profile's Applio model (default true). */
  perkuat_warna?: boolean;
  /** §28 "Ubah suara": the team's own VO recording (job source `$sumber`) turned into the profile voice. */
  audio?: '$sumber';
  /** §36 with `audio`: only write down what the recording says (no voice). */
  hanya_tulis?: boolean;
  /** §36 random number of the neural reader: a redone sentence sounds different. */
  seed?: number;
  /** §36 one part of a long story (or a redone sentence): not added to the brand library by itself. */
  bagian?: boolean;
}
export const TTS_MODELS = ['andika', 'chatterbox', 'libra'] as const;
export type TtsModel = (typeof TTS_MODELS)[number];
/** Chatterbox styles (§28). */
export const TTS_GAYA_CHATTERBOX = ['natural', 'jualan', 'ramah', 'cerita', 'tegas', 'heboh'] as const;
/** Libra styles (§37). */
export const TTS_GAYA_LIBRA = GAYA_LIBRA.map((g) => g.id) as unknown as readonly (typeof GAYA_LIBRA)[number]['id'][];
export const TTS_GAYA = [...TTS_GAYA_CHATTERBOX, ...TTS_GAYA_LIBRA] as const;
export type TtsGaya = (typeof TTS_GAYA_CHATTERBOX)[number] | (typeof GAYA_LIBRA)[number]['id'];
export const TTS_TEMPO = TEMPO_LIBRA.filter((t) => t.id).map((t) => t.id) as unknown as readonly ('pelan' | 'cepat')[];
export type TtsTempo = 'pelan' | 'cepat';
export type TtsLibraSuara = (typeof SUARA_LIBRA)[number];
export const TTS_LIMITS = { kalimat: 60, kalimat_neural: 25, huruf: 1000, kecepatan: [0.5, 2] as const, jeda_ms: [0, 3000] as const };
export const DEFAULT_VOICE = 'windows:Andika';

const bad = (msg: string): never => {
  throw new StorageError('EDIT_INVALID', msg);
};

/** Browser request → engine input (untrusted). Either `teks` (split here) or `kalimat`. */
export function validateTtsJob(o: Record<string, unknown>): EngineJobInput {
  const extra = Object.keys(o).filter((k) => !['project_id', 'mode', 'tts', 'sources'].includes(k));
  if (extra.length) bad(`field tidak dikenal: ${extra.join(', ')}`);
  if (!isSafeId(o.project_id)) bad('project_id tidak valid');
  const t = (o.tts ?? {}) as Record<string, unknown>;
  const te = Object.keys(t).filter((k) => !['teks', 'kalimat', 'suara', 'kecepatan', 'jeda_ms', 'model', 'gaya', 'perkuat_warna', 'audio', 'hanya_tulis', 'seed', 'bagian', 'tempo', 'libra_suara'].includes(k));
  if (te.length) bad(`tts: field tidak dikenal ${te.join(', ')}`);
  const libra = t.model === 'libra';
  // §37: Libra without a voice swap says "bawaan" (or nothing): its own voice is used as it is.
  const bawaan = libra && (t.suara === undefined || t.suara === '' || t.suara === SUARA_BAWAAN);
  const suara0 = bawaan ? SUARA_BAWAAN : t.suara === undefined || t.suara === '' ? DEFAULT_VOICE : typeof t.suara === 'string' && /^[a-z0-9_-]{1,20}:[\p{L}\p{N} ._()-]{1,60}$/u.test(t.suara) ? t.suara : bad('suara tidak valid');
  const profil = !bawaan && !suara0.startsWith('windows:');
  const num0 = (v: unknown, what: string, [lo, hi]: readonly [number, number], dflt: number) => (v === undefined ? dflt : typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : bad(`${what} harus ${lo}–${hi}`));
  const kec = Math.round(num0(t.kecepatan, 'kecepatan', TTS_LIMITS.kecepatan, 1) * 100) / 100;
  const base = { project_id: o.project_id as string, mode: 'tts' as const, preset: 'tts', brief: { produk: '', varian: '', harga: '', placement: 'tiktok' as const, catatan: '' }, ai: false };
  for (const k of ['hanya_tulis', 'bagian'] as const) if (t[k] !== undefined && typeof t[k] !== 'boolean') bad(`${k} harus true/false`);
  if (t.hanya_tulis === true && t.audio === undefined) bad('Menulis isi rekaman butuh satu rekaman');
  // §28 Ubah suara: one recording (any voice) → a trained profile; no text, reader or style.
  if (t.audio !== undefined) {
    if (t.audio !== '$sumber') bad('tts.audio harus $sumber');
    if (!profil && t.hanya_tulis !== true) bad('Ubah suara butuh suara profil (Ayu/Grace/Julia)');
    const src = Array.isArray(o.sources) && o.sources.length === 1 ? ((o.sources[0] ?? {}) as Record<string, unknown>) : bad('Ubah suara butuh tepat satu rekaman');
    const r = (src.ref ?? {}) as Record<string, unknown>;
    if (src.kunci !== '$sumber' || !isSafeId(r.media_id) || !isSafeId(r.version_id)) bad('rekaman VO tidak valid');
    return { ...base, sources: [{ kunci: '$sumber', ref: { media_id: r.media_id as string, version_id: r.version_id as string } }], tts: { kalimat: [], suara: suara0, kecepatan: kec, jeda_ms: 0, audio: '$sumber', ...(t.hanya_tulis === true ? { hanya_tulis: true } : {}) } };
  }
  if (o.sources !== undefined && !(Array.isArray(o.sources) && o.sources.length === 0)) bad('sources hanya untuk Ubah suara');
  const model = t.model === undefined ? 'andika' : (TTS_MODELS as readonly unknown[]).includes(t.model) ? (t.model as TtsModel) : bad('model pembaca tidak dikenal');
  // Styles are checked per reader: a Chatterbox style means nothing to Libra and the other way round (Andika ignores it).
  const daftarGaya: readonly unknown[] = model === 'libra' ? TTS_GAYA_LIBRA : TTS_GAYA_CHATTERBOX;
  const gaya = t.gaya === undefined ? (model === 'libra' ? GAYA_LIBRA_AWAL : 'natural') : model === 'andika' ? (TTS_GAYA as readonly unknown[]).includes(t.gaya) ? (t.gaya as TtsGaya) : bad('gaya bicara tidak dikenal') : daftarGaya.includes(t.gaya) ? (t.gaya as TtsGaya) : bad(model === 'libra' ? 'gaya bicara Libra tidak dikenal' : 'gaya bicara tidak dikenal untuk pembaca ini');
  if (t.perkuat_warna !== undefined && typeof t.perkuat_warna !== 'boolean') bad('perkuat_warna harus true/false');
  if (model !== 'libra' && (t.tempo !== undefined || t.libra_suara !== undefined)) bad('Tempo dan suara bawaan hanya untuk pembaca Libra');
  const tempo = t.tempo === undefined ? undefined : (TTS_TEMPO as readonly unknown[]).includes(t.tempo) ? (t.tempo as TtsTempo) : bad('tempo harus pelan atau cepat');
  const libraSuara = t.libra_suara === undefined ? SUARA_LIBRA[0] : (SUARA_LIBRA as readonly unknown[]).includes(t.libra_suara) ? (t.libra_suara as TtsLibraSuara) : bad('suara bawaan Libra tidak dikenal');
  if (model === 'libra' && suara0.startsWith('windows:')) bad('Libra memakai suara bawaannya sendiri atau suara profil (Ayu/Grace/Julia), bukan suara komputer');
  if (model === 'chatterbox' && !profil) bad(`Model ${model} meniru rekaman asli: pilih suara profil (Ayu/Grace/Julia)`);
  const kalimat = Array.isArray(t.kalimat) ? (t.kalimat as unknown[]).map((k) => (typeof k === 'string' ? k.replace(/\s+/g, ' ').trim() : bad('kalimat harus teks'))).filter(Boolean) : typeof t.teks === 'string' ? splitKalimat(t.teks) : bad('Isi teks yang mau diucapkan');
  if (!kalimat.length) bad('Isi teks yang mau diucapkan');
  if (kalimat.length > TTS_LIMITS.kalimat) bad(`Maksimal ${TTS_LIMITS.kalimat} kalimat per job (sekarang ${kalimat.length})`);
  const long = kalimat.findIndex((k) => k.length > TTS_LIMITS.huruf);
  if (long >= 0) bad(`Kalimat ${long + 1} terlalu panjang (maks ${TTS_LIMITS.huruf} huruf)`);
  if (model !== 'andika' && kalimat.length > TTS_LIMITS.kalimat_neural) bad(`Model ${model} maksimal ${TTS_LIMITS.kalimat_neural} kalimat per job${model === 'chatterbox' ? ' (±4 menit proses per 30 detik suara)' : ''}`);
  if (t.seed !== undefined && !(Number.isInteger(t.seed) && (t.seed as number) >= 0 && (t.seed as number) <= 1_000_000_000)) bad('angka acak harus 0–1000000000');
  return {
    ...base,
    sources: [],
    tts: { kalimat, suara: suara0, kecepatan: kec, jeda_ms: Math.round(num0(t.jeda_ms, 'jeda antar kalimat (ms)', TTS_LIMITS.jeda_ms, 300)), ...(model === 'libra' ? { model, gaya, ...(tempo ? { tempo } : {}), libra_suara: libraSuara } : model !== 'andika' ? { model, gaya, perkuat_warna: t.perkuat_warna !== false } : {}), ...(t.seed !== undefined ? { seed: t.seed as number } : {}), ...(t.bagian === true ? { bagian: true } : {}) },
  };
}

// ------------------------------------------------------------------ result → Media + Brand Kit

export interface VoSentence {
  no: number;
  teks: string;
  /** Position in the whole take (seconds). */
  mulai: number;
  akhir: number;
  durasi: number;
  /** Relative to the sentence file (seconds). */
  kata: VoWord[];
  ref: MediaRef | null;
}
export interface TtsView {
  job_id: string;
  suara: string;
  kecepatan: number;
  jeda_ms: number;
  total_durasi: number;
  /** §28: reader used (`andika`, `chatterbox`, `ubah_suara`; old jobs may say `zonos`); word times are estimates for neural readers. */
  model: string;
  gaya: string | null;
  kata_perkiraan: boolean;
  gabungan: MediaRef | null;
  /** Brand Kit asset id of the whole take (`$vo:<id>` for the engine). */
  aset_id: string | null;
  kalimat: VoSentence[];
  /** §36 neural readers: the take was re-coloured with the profile model. */
  perkuat_warna: boolean;
  /** §36 "only write down" job: the recording's words, one sentence per line. */
  tulisan: string | null;
  /** §36 plain-language warning from the engine (e.g. the recording's words could not be read). */
  peringatan: string | null;
}
const voIndexPath = (ws: Workspace, versionId: string) => {
  if (!isSafeId(versionId)) throw new StorageError('NOT_FOUND', 'Versi media tidak ditemukan');
  return path.join(ws.root, LAYOUT.meta, 'vo', `${versionId}.json`);
};
export async function readVoIndex(ws: Workspace, versionId: string): Promise<VoIndex | null> {
  try {
    return JSON.parse(await fsp.readFile(voIndexPath(ws, versionId), 'utf8')) as VoIndex;
  } catch {
    return null;
  }
}

const sec = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 24 * 3600 ? Math.round(v * 1000) / 1000 : 0);
const words = (x: unknown): VoWord[] =>
  (Array.isArray(x) ? (x as Record<string, unknown>[]) : [])
    .slice(0, 2000)
    .filter((w) => w && typeof w.teks === 'string' && w.teks.trim())
    .map((w) => ({ teks: String(w.teks).slice(0, 60), mulai: sec(w.mulai), akhir: Math.max(sec(w.mulai), sec(w.akhir)) }));

/**
 * The finished job's voice over. First call imports it (idempotent: `out/impor.json` remembers
 * what was imported), so the team can play it right away and every feature can pick it.
 */
/** One import at a time per job (the server imports on finish while a page may read it too). */
const ttsReading = new Map<string, Promise<TtsView>>();
export function readTtsResult(ws: Workspace, projectId: string, jobId: string): Promise<TtsView> {
  const key = `${ws.root}|${projectId}|${jobId}`;
  const had = ttsReading.get(key);
  if (had) return had;
  const p = readTtsResultOnce(ws, projectId, jobId).finally(() => ttsReading.delete(key));
  ttsReading.set(key, p);
  return p;
}
async function readTtsResultOnce(ws: Workspace, projectId: string, jobId: string): Promise<TtsView> {
  const s = await readEngineStatus(ws, projectId, jobId);
  if (s.mode !== 'tts') bad('Job ini bukan VO Gen');
  if (s.state !== 'siap') throw new StorageError('PRECONDITION', 'Suara belum siap');
  const jdir = engineJobDir(ws, projectId, jobId);
  const out = path.join(jdir, 'out');
  const raw = JSON.parse(await fsp.readFile(path.join(out, 'tts.json'), 'utf8').catch(() => bad('tts.json belum ada'))) as Record<string, unknown>;
  const files = (Array.isArray(raw.file) ? (raw.file as Record<string, unknown>[]) : []).slice(0, TTS_LIMITS.kalimat);
  /** Only plain file names inside out/vo/ are used (never a path from the engine). */
  const local = async (rel: unknown): Promise<string | null> => {
    const name = typeof rel === 'string' ? path.basename(rel.replace(/\\/g, '/')) : '';
    if (!/^[A-Za-z0-9_-]{1,40}\.wav$/.test(name)) return null;
    const abs = path.join(out, 'vo', name);
    return (await fsp.stat(abs).catch(() => null))?.isFile() ? abs : null;
  };
  const importedFile = path.join(out, 'impor.json');
  type Imported = { gabungan: MediaRef | null; aset_id: string | null; kalimat: (MediaRef | null)[] };
  let imp = JSON.parse(await fsp.readFile(importedFile, 'utf8').catch(() => 'null')) as Imported | null;
  const sentences = files.map((f, i) => ({
    no: typeof f.no === 'number' ? f.no : i + 1,
    teks: typeof f.teks === 'string' ? f.teks.slice(0, 1000) : '',
    mulai: sec(f.mulai),
    akhir: sec(f.akhir),
    durasi: sec(f.durasi),
    kata: words(f.kata),
  }));
  const fullText = sentences.map((k) => k.teks).join(' ');
  const model = typeof raw.model === 'string' && /^[a-z_]{1,20}$/.test(raw.model) ? raw.model : 'andika';
  const tambahan = {
    perkuat_warna: raw.perkuat_warna !== false,
    tulisan: typeof raw.tulisan === 'string' ? raw.tulisan.slice(0, 20_000) : null,
    peringatan: typeof raw.peringatan === 'string' ? raw.peringatan.slice(0, 300) : null,
  };
  // §36 "only write down": there is no voice to import.
  if (model === 'tulis') return { job_id: jobId, suara: '', kecepatan: 1, jeda_ms: 0, total_durasi: sec(raw.total_durasi), model, gaya: null, kata_perkiraan: false, gabungan: null, aset_id: null, kalimat: [], ...tambahan };
  const label = fullText.trim() ? fullText : `Ubah suara ke ${typeof raw.suara === 'string' && raw.suara !== SUARA_BAWAAN ? namaKarakter({ nama: raw.suara.split(':').slice(1).join(':').slice(0, 40), backend: raw.suara.split(':')[0]! }) : 'profil'}`;
  if (!imp) {
    // The job folder is inside the workspace and an import must come from outside it: via a temp copy.
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-vo-'));
    await fsp.mkdir(path.join(ws.root, LAYOUT.meta, 'vo'), { recursive: true });
    const one = async (abs: string | null, name: string) => {
      if (!abs) return null;
      const copy = path.join(tmp, path.basename(abs));
      await fsp.copyFile(abs, copy);
      try {
        return await importMedia(ws, { sourcePath: copy, scope: { kind: 'shared' }, display_name: name, actor: 'user' });
      } finally {
        await fsp.rm(copy, { force: true }).catch(() => undefined);
      }
    };
    // §36: a part of a long story (or a redone sentence) gets no joined take of its own in Media —
    // the story's parts are joined from the files on disk, and one sentence is already one file.
    const g = raw.bagian === true ? null : await one(await local((raw.gabungan as Record<string, unknown> | undefined)?.file), `VO ${jobId}.wav`);
    const per: (MediaRef | null)[] = [];
    for (const [i, f] of files.entries()) {
      const r = await one(await local(f.file), `VO ${jobId} kalimat ${String(i + 1).padStart(2, '0')}.wav`);
      per.push(r ? { media_id: r.media.media_id, version_id: r.version.version_id } : null);
      // Each sentence file carries its own text + word times (subtitle without Whisper).
      if (r) await writeJsonAtomic(voIndexPath(ws, r.version.version_id), { schema: 'vo-index/1', job_id: jobId, teks: sentences[i]!.teks, kalimat: [{ teks: sentences[i]!.teks, mulai: 0, akhir: sentences[i]!.durasi, kata: sentences[i]!.kata }] } satisfies VoIndex);
    }
    const gref = g ? { media_id: g.media.media_id, version_id: g.version.version_id } : raw.bagian === true && per.length === 1 ? per[0]! : null;
    let asetId: string | null = null;
    if (gref && g) {
      // §36: without any words (speech not read) the take stays out of the library — videos would refuse it.
      if (fullText.trim()) {
        await writeJsonAtomic(voIndexPath(ws, gref.version_id), { schema: 'vo-index/1', job_id: jobId, teks: fullText, kalimat: sentences.map((k) => ({ teks: k.teks, mulai: k.mulai, akhir: k.akhir, kata: k.kata })) } satisfies VoIndex);
        // The whole take joins the brand's library as kind "vo" (own voice → usable in ads). Not for one part of a long story.
        if (raw.bagian !== true) asetId = await tambahAsetVo(ws, projectId, jobId.toLowerCase(), gref, label, model === 'ubah_suara' ? 'ubah-suara' : 'tts');
      }
    }
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    imp = { gabungan: gref, aset_id: asetId, kalimat: per };
    await writeJsonAtomic(importedFile, imp);
  }
  return {
    job_id: jobId,
    suara: typeof raw.suara === 'string' ? raw.suara.slice(0, 80) : '',
    kecepatan: typeof raw.kecepatan === 'number' ? raw.kecepatan : 1,
    jeda_ms: typeof raw.jeda_ms === 'number' ? raw.jeda_ms : 300,
    total_durasi: sec(raw.total_durasi),
    model,
    gaya: typeof raw.gaya === 'string' && (TTS_GAYA as readonly string[]).includes(raw.gaya) ? raw.gaya : null,
    kata_perkiraan: raw.kata_perkiraan === true,
    gabungan: imp.gabungan,
    aset_id: imp.aset_id,
    kalimat: sentences.map((k, i) => ({ ...k, ref: imp!.kalimat[i] ?? null })),
    ...tambahan,
  };
}

/** A whole take → Brand Kit asset of kind `vo`. null = the library is full (the media stays usable). */
async function tambahAsetVo(ws: Workspace, projectId: string, tag: string, ref: MediaRef, label: string, jalur: 'tts' | 'ubah-suara'): Promise<string | null> {
  const kit = await readBrandFor(ws, (await readProject(ws, projectId)).brand_id);
  const id = `vo-${tag}`.slice(0, 40);
  if (kit.aset.some((a) => a.id === id)) return id;
  const asset: BrandAsset = { id, ref, jenis: 'vo', nama: `VO: ${label.slice(0, 70)}`, tag: ['vo', jalur], lisensi: { status: 'milik_sendiri', bukti: '', iklan: true }, mood: '', bpm: null, instrumental: null, produk: '', varian: '', ada_teks_bawaan: false, catatan: label.slice(0, 200) };
  const { schema_version: _s, brand_id: _b, revision: _r, updated_at: _u, ...input } = kit;
  void _s;
  void _b;
  void _r;
  void _u;
  return setBrandKit(ws, { brand_id: kit.brand_id, expected_revision: kit.revision, kit: { ...input, aset: [...kit.aset, asset] }, actor: 'user' }).then(
    () => id,
    () => null,
  );
}

// ------------------------------------------------------------------ §36 long story: parts → one take

/** 16-bit PCM WAV as the engine writes it. */
function bacaWav(buf: Buffer): { format: Buffer; data: Buffer; perDetik: number; blok: number } {
  let format: Buffer | null = null;
  let data: Buffer | null = null;
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE') {
    for (let o = 12; o + 8 <= buf.length; ) {
      const nama = buf.toString('latin1', o, o + 4);
      const n = buf.readUInt32LE(o + 4);
      if (nama === 'fmt ') format = buf.subarray(o + 8, o + 8 + Math.min(n, 16));
      else if (nama === 'data') data = buf.subarray(o + 8, o + 8 + n);
      o += 8 + n + (n % 2);
    }
  }
  if (!format || format.length < 16 || !data) return bad('file suara bagian tidak terbaca');
  return { format, data, perDetik: format.readUInt32LE(8), blok: format.readUInt16LE(12) };
}

function tulisWav(format: Buffer, data: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  format.copy(h, 20, 0, 16);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const ttsMenggabung = new Map<string, Promise<TtsView>>();
/**
 * §36: the finished parts of a long story (in order) → one take in Media + the brand library, with
 * the text and timings of every sentence. Asking again for the same parts gives the same result.
 */
export function joinTtsParts(ws: Workspace, projectId: string, jobIds: unknown): Promise<TtsView> {
  const ids = Array.isArray(jobIds) && jobIds.length >= 2 && jobIds.length <= 100 && jobIds.every((j) => isSafeId(j)) && new Set(jobIds).size === jobIds.length ? (jobIds as string[]) : bad('daftar bagian suara tidak valid (2–100 bagian)');
  const key = `${ws.root}|${projectId}|${ids.join()}`;
  const had = ttsMenggabung.get(key);
  if (had) return had;
  const p = joinTtsPartsOnce(ws, projectId, ids).finally(() => ttsMenggabung.delete(key));
  ttsMenggabung.set(key, p);
  return p;
}
async function joinTtsPartsOnce(ws: Workspace, projectId: string, ids: string[]): Promise<TtsView> {
  const views: TtsView[] = [];
  for (const id of ids) views.push(await readTtsResult(ws, projectId, id));
  const wavs: ReturnType<typeof bacaWav>[] = [];
  for (const id of ids) wavs.push(bacaWav(await fsp.readFile(path.join(engineJobDir(ws, projectId, id), 'out', 'vo', 'gabungan.wav')).catch(() => bad('file suara salah satu bagian sudah tidak ada'))));
  const { format, perDetik, blok } = wavs[0]!;
  if (wavs.some((w) => !w.format.equals(format))) bad('format suara antar bagian berbeda; buat ulang ceritanya');
  const potongan: Buffer[] = [];
  const kalimat: VoSentence[] = [];
  let byte = 0;
  for (const [i, v] of views.entries()) {
    const geser = byte / perDetik;
    for (const k of v.kalimat) kalimat.push({ ...k, no: kalimat.length + 1, mulai: sec(k.mulai + geser), akhir: sec(k.akhir + geser) });
    potongan.push(wavs[i]!.data);
    byte += wavs[i]!.data.length;
    if (i + 1 < views.length) {
      const jeda = Buffer.alloc(Math.round((perDetik / blok) * (v.jeda_ms / 1000)) * blok);
      potongan.push(jeda);
      byte += jeda.length;
    }
  }
  const total = sec(byte / perDetik);
  const teks = kalimat.map((k) => k.teks).join(' ');
  const catatan = path.join(engineJobDir(ws, projectId, ids[0]!), 'out', 'gabung.json');
  let imp = JSON.parse(await fsp.readFile(catatan, 'utf8').catch(() => 'null')) as { jobs: string; ref: MediaRef; aset_id: string | null } | null;
  if (!imp || imp.jobs !== ids.join()) {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-vo-'));
    try {
      const file = path.join(tmp, 'gabungan.wav');
      await fsp.writeFile(file, tulisWav(format, Buffer.concat(potongan)));
      const r = await importMedia(ws, { sourcePath: file, scope: { kind: 'shared' }, display_name: `VO lengkap ${ids[0]}.wav`, actor: 'user' });
      const ref = { media_id: r.media.media_id, version_id: r.version.version_id };
      await fsp.mkdir(path.join(ws.root, LAYOUT.meta, 'vo'), { recursive: true });
      await writeJsonAtomic(voIndexPath(ws, ref.version_id), { schema: 'vo-index/1', job_id: ids[0]!, teks, kalimat: kalimat.map((k) => ({ teks: k.teks, mulai: k.mulai, akhir: k.akhir, kata: k.kata })) } satisfies VoIndex);
      const aset_id = await tambahAsetVo(ws, projectId, `${ids[0]!.toLowerCase()}-g${ids.length}`, ref, teks, 'tts');
      imp = { jobs: ids.join(), ref, aset_id };
      await writeJsonAtomic(catatan, imp);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return { ...views[0]!, total_durasi: total, gabungan: imp.ref, aset_id: imp.aset_id, kalimat };
}

// ------------------------------------------------------------------ voices

export interface TtsVoice {
  id: string;
  nama: string;
  bahasa: string;
  gender: string;
  backend: string;
}

export interface TtsModelInfo {
  id: TtsModel;
  nama: string;
  siap: boolean;
  gaya: boolean;
}
export interface TtsGayaInfo {
  id: TtsGaya;
  label: string;
  jeda_ms: number;
}
export interface TtsOptions {
  suara: TtsVoice[];
  model: TtsModelInfo[];
  gaya: TtsGayaInfo[];
}

/** `engine tts` with `{"tts":{"daftar_suara":true}}` in a temporary job folder (a few seconds). */
export async function listTtsVoices(cfg: EngineConfig, opts: { timeoutMs?: number } = {}): Promise<TtsVoice[]> {
  return (await listTtsOptions(cfg, opts)).suara;
}

/** §28: voices + readers (with install state) + speaking styles, from the engine. */
export async function listTtsOptions(cfg: EngineConfig, opts: { timeoutMs?: number } = {}): Promise<TtsOptions> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-suara-'));
  try {
    await writeJsonAtomic(path.join(dir, 'job.json'), { schema: 'engine-job/1', job_id: 'SUARA', mode: 'tts', tts: { daftar_suara: true } });
    await new Promise<void>((resolve) => {
      const child = spawn(cfg.command, [cfg.script, 'tts', dir], { cwd: cfg.root, windowsHide: true, env: engineEnv(process.env, cfg), stdio: 'ignore' });
      lowerPriority(child);
      const t = setTimeout(() => killTree(child), opts.timeoutMs ?? 60_000);
      child.on('close', () => (clearTimeout(t), resolve()));
      child.on('error', () => (clearTimeout(t), resolve()));
    });
    const r = JSON.parse(await fsp.readFile(path.join(dir, 'out', 'tts.json'), 'utf8').catch(() => '{}')) as { suara?: unknown; model?: unknown; gaya?: unknown };
    const s = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
    const arr = (x: unknown) => (Array.isArray(x) ? (x as Record<string, unknown>[]) : []).slice(0, 100).filter((v) => v && typeof v.id === 'string');
    return {
      suara: arr(r.suara).map((v) => ({ id: s(v.id, 80), nama: s(v.nama, 80), bahasa: s(v.bahasa, 20), gender: s(v.gender, 20), backend: s(v.backend, 20) })),
      model: arr(r.model)
        .filter((v) => (TTS_MODELS as readonly unknown[]).includes(v.id))
        .map((v) => ({ id: v.id as TtsModel, nama: s(v.nama, 60), siap: v.siap === true, gaya: v.gaya === true })),
      gaya: arr(r.gaya)
        .filter((v) => (TTS_GAYA as readonly unknown[]).includes(v.id))
        .map((v) => ({ id: v.id as TtsGaya, label: s(v.label, 60), jeda_ms: typeof v.jeda_ms === 'number' && v.jeda_ms >= 0 && v.jeda_ms <= 3000 ? Math.round(v.jeda_ms) : 300 })),
    };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
