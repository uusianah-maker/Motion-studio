import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { MEDIA_AREAS, type Workspace, loadRegistry, runFfmpeg } from '../../core.js';
import { ApiError } from '../../errors.js';
import type { Mt2Ref } from '../kontrak.js';

/**
 * Motion Transfer v2 local QC building blocks (team gerak-qc-gabung; DESAIN-TEKNIS §4.9).
 * No AI and no native image library: FFmpeg (low priority, via core runFfmpeg) decodes a few small
 * RGB frames and the pixel statistics below are plain arithmetic. Every score is 0–100 and a rough
 * helper for the team, never a verdict.
 */

/** One decoded frame: RGB24, `w` x `h`. */
export interface Bingkai {
  w: number;
  h: number;
  data: Buffer;
}
/** A rectangle as fractions of the frame (0–1). */
export interface Wilayah {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export const SELURUH: Wilayah = { x0: 0, y0: 0, x1: 1, y1: 1 };

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** Map a similarity in [bawah, atas] to 0–100. */
export const skala = (k: number, bawah: number, atas: number): number => Math.round(100 * clamp((k - bawah) / (atas - bawah), 0, 1));

// ------------------------------------------------------------------ media on disk

/** Run `fn` with the local file of an ACTIVE media version (the file only lives during `fn`). */
export async function denganBerkasMedia<T>(ws: Workspace, ref: Mt2Ref, fn: (abs: string) => Promise<T>): Promise<T> {
  const reg = await loadRegistry(ws);
  const v = reg.versions[ref.version_id];
  if (!v || v.media_id !== ref.media_id || v.lifecycle !== 'active') throw new ApiError(409, 'PRECONDITION', 'Berkas media tidak aktif (di Trash atau tidak dikenal)');
  return ws.blobs.withLocalFile(await ws.blobs.resolve(v.rel_path, MEDIA_AREAS), fn);
}

/** A private temp folder under `base`, removed by `selesai()`. */
export async function folderKerja(base: string): Promise<{ dir: string; selesai: () => Promise<void> }> {
  await fsp.mkdir(base, { recursive: true });
  const dir = await fsp.mkdtemp(path.join(base, 'msc-mt2-k-'));
  return { dir, selesai: () => fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined) };
}

// ------------------------------------------------------------------ frame extraction (FFmpeg)

const argsDasar = ['-hide_banner', '-nostdin', '-v', 'error', '-y'];

/**
 * `jumlah` frames spread evenly over `durasi` seconds of `file` (optionally starting at `dari`),
 * scaled to `w` x `h` (no aspect kept: statistics only). Fewer frames come back for a very short clip.
 */
export async function ambilBingkai(file: string, o: { jumlah: number; durasi: number; dari?: number; w: number; h: number; dir: string; signal?: AbortSignal }): Promise<Bingkai[]> {
  const out = path.join(o.dir, `b-${randomBytes(4).toString('hex')}.raw`);
  const fps = Math.max(0.2, o.jumlah / Math.max(0.2, o.durasi));
  const seek = o.dari && o.dari > 0 ? ['-ss', o.dari.toFixed(3), '-t', Math.max(0.2, o.durasi).toFixed(3)] : ['-t', Math.max(0.2, o.durasi).toFixed(3)];
  await runFfmpeg([...argsDasar, ...seek, '-i', file, '-an', '-vf', `fps=${fps.toFixed(4)},scale=${o.w}:${o.h}:flags=area`, '-frames:v', String(o.jumlah), '-f', 'rawvideo', '-pix_fmt', 'rgb24', out], { cwd: o.dir, ...(o.signal ? { signal: o.signal } : {}) });
  const raw = await fsp.readFile(out);
  await fsp.rm(out, { force: true });
  const ukuran = o.w * o.h * 3;
  const frames: Bingkai[] = [];
  for (let i = 0; i + ukuran <= raw.length; i += ukuran) frames.push({ w: o.w, h: o.h, data: raw.subarray(i, i + ukuran) });
  if (!frames.length) throw new ApiError(422, 'PRECONDITION', 'Video tidak bisa dibaca per bingkai');
  return frames;
}

const EKSTENSI: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
/** Decode one stored picture (bytes + mime) to a small RGB frame. */
export async function bingkaiDariGambar(bytes: Buffer, mime: string, o: { w: number; h: number; dir: string; signal?: AbortSignal }): Promise<Bingkai> {
  const id = randomBytes(4).toString('hex');
  const src = path.join(o.dir, `g-${id}${EKSTENSI[mime] ?? '.png'}`);
  const out = path.join(o.dir, `g-${id}.raw`);
  await fsp.writeFile(src, bytes);
  try {
    await runFfmpeg([...argsDasar, '-i', src, '-vf', `scale=${o.w}:${o.h}:flags=area`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out], { cwd: o.dir, ...(o.signal ? { signal: o.signal } : {}) });
    const raw = await fsp.readFile(out);
    if (raw.length < o.w * o.h * 3) throw new ApiError(422, 'PRECONDITION', 'Gambar tidak bisa dibaca');
    return { w: o.w, h: o.h, data: raw.subarray(0, o.w * o.h * 3) };
  } finally {
    await fsp.rm(src, { force: true }).catch(() => undefined);
    await fsp.rm(out, { force: true }).catch(() => undefined);
  }
}

/** `jumlah` JPEG frames of a clip as files in memory (for the optional text-AI judge). */
export async function ambilJpeg(file: string, o: { jumlah: number; durasi: number; dir: string; signal?: AbortSignal }): Promise<Buffer[]> {
  const awal = `j-${randomBytes(3).toString('hex')}`;
  const fps = Math.max(0.2, o.jumlah / Math.max(0.2, o.durasi));
  await runFfmpeg([...argsDasar, '-t', Math.max(0.2, o.durasi).toFixed(3), '-i', file, '-an', '-vf', `fps=${fps.toFixed(4)},scale=270:480:flags=area`, '-frames:v', String(o.jumlah), '-q:v', '5', path.join(o.dir, `${awal}-%d.jpg`)], { cwd: o.dir, ...(o.signal ? { signal: o.signal } : {}) });
  const out: Buffer[] = [];
  for (let i = 1; i <= o.jumlah; i++) {
    const f = path.join(o.dir, `${awal}-${i}.jpg`);
    const b = await fsp.readFile(f).catch(() => null);
    if (b) out.push(b);
    await fsp.rm(f, { force: true }).catch(() => undefined);
  }
  return out;
}

// ------------------------------------------------------------------ pixel statistics

const BIN = 4; // 4 x 4 x 4 colour bins
const NBIN = BIN * BIN * BIN;

function* pikselDi(f: Bingkai, r: Wilayah): Generator<[number, number, number]> {
  const x0 = clamp(Math.floor(r.x0 * f.w), 0, f.w - 1);
  const x1 = clamp(Math.ceil(r.x1 * f.w), x0 + 1, f.w);
  const y0 = clamp(Math.floor(r.y0 * f.h), 0, f.h - 1);
  const y1 = clamp(Math.ceil(r.y1 * f.h), y0 + 1, f.h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * f.w + x) * 3;
      yield [f.data[i]!, f.data[i + 1]!, f.data[i + 2]!];
    }
  }
}
const binDari = (r: number, g: number, b: number) => ((r >> 6) * BIN + (g >> 6)) * BIN + (b >> 6);

/** Normalised colour histogram (sums to 1) over the given regions of the given frames. */
export function histogram(frames: Bingkai[], wilayah: Wilayah[]): number[] {
  const h = new Array<number>(NBIN).fill(0);
  let n = 0;
  for (const f of frames) {
    for (const w of wilayah) {
      for (const [r, g, b] of pikselDi(f, w)) {
        h[binDari(r, g, b)]!++;
        n++;
      }
    }
  }
  return n ? h.map((x) => x / n) : h;
}
/** Histogram intersection, 0 (nothing alike) – 1 (same). */
export const irisan = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + Math.min(x, b[i] ?? 0), 0);

const abu = (r: number, g: number, b: number) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

/** Mean brightness 0–1 of a region. */
export function terang(f: Bingkai, w: Wilayah = SELURUH): number {
  let s = 0;
  let n = 0;
  for (const [r, g, b] of pikselDi(f, w)) {
    s += abu(r, g, b);
    n++;
  }
  return n ? s / n : 0;
}
/** Standard deviation of brightness 0–1 (a flat / empty frame is ~0). */
export function sebaran(f: Bingkai, w: Wilayah = SELURUH): number {
  const m = terang(f, w);
  let s = 0;
  let n = 0;
  for (const [r, g, b] of pikselDi(f, w)) {
    s += (abu(r, g, b) - m) ** 2;
    n++;
  }
  return n ? Math.sqrt(s / n) : 0;
}
/** Mean edge strength 0–1 of a region (horizontal + vertical brightness steps). */
export function kekuatanTepi(f: Bingkai, w: Wilayah = SELURUH): number {
  const x0 = clamp(Math.floor(w.x0 * f.w), 0, f.w - 2);
  const x1 = clamp(Math.ceil(w.x1 * f.w), x0 + 2, f.w);
  const y0 = clamp(Math.floor(w.y0 * f.h), 0, f.h - 2);
  const y1 = clamp(Math.ceil(w.y1 * f.h), y0 + 2, f.h);
  const L = (x: number, y: number) => {
    const i = (y * f.w + x) * 3;
    return abu(f.data[i]!, f.data[i + 1]!, f.data[i + 2]!);
  };
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1 - 1; y++) {
    for (let x = x0; x < x1 - 1; x++) {
      s += Math.abs(L(x + 1, y) - L(x, y)) + Math.abs(L(x, y + 1) - L(x, y));
      n++;
    }
  }
  return n ? s / n / 2 : 0;
}
/** Mean absolute colour difference 0–1 between two frames of the same size. */
export function bedaBingkai(a: Bingkai, b: Bingkai): number {
  const n = Math.min(a.data.length, b.data.length);
  if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.abs(a.data[i]! - b.data[i]!);
  return s / n / 255;
}

/** The most common colour (4x4x4 bins, averaged inside the biggest bin) of regions over frames, "#rrggbb"-free: [r,g,b]. */
export function warnaDominan(frames: Bingkai[], wilayah: Wilayah[]): [number, number, number] | null {
  const jum = new Array<number>(NBIN).fill(0);
  const sum = Array.from({ length: NBIN }, () => [0, 0, 0]);
  for (const f of frames) {
    for (const w of wilayah) {
      for (const [r, g, b] of pikselDi(f, w)) {
        const k = binDari(r, g, b);
        jum[k]!++;
        const s = sum[k]!;
        s[0]! += r;
        s[1]! += g;
        s[2]! += b;
      }
    }
  }
  let best = -1;
  for (let k = 0; k < NBIN; k++) if (jum[k]! > 0 && (best < 0 || jum[k]! > jum[best]!)) best = k;
  if (best < 0) return null;
  const n = jum[best]!;
  const s = sum[best]!;
  return [s[0]! / n, s[1]! / n, s[2]! / n];
}
/** "#rrggbb" → [r,g,b]; null when malformed. */
export function warnaDariHex(hex: string | null | undefined): [number, number, number] | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : null;
}
/** Colour distance 0 (same) – 1 (black vs white). */
export const jarakWarna = (a: [number, number, number], b: [number, number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / Math.hypot(255, 255, 255);

// ------------------------------------------------------------------ the three simple values

/** One value plus the reasons (Indonesian) when it is below 80. */
export interface HasilNilai {
  skor: number;
  alasan: string[];
}
/** Used when something to compare against is missing: a middling value and a plain reason. */
export const netral = (alasan: string): HasilNilai => ({ skor: 70, alasan: [alasan] });

const BODI_ATAS: Wilayah = { x0: 0.25, y0: 0.28, x1: 0.75, y1: 0.55 };
const BODI_BAWAH: Wilayah = { x0: 0.25, y0: 0.55, x1: 0.75, y1: 0.85 };
const BODI_UTUH: Wilayah = { x0: 0.25, y0: 0.28, x1: 0.75, y1: 0.85 };
export type JenisBagian = 'atasan' | 'bawahan' | 'utuh';
const WILAYAH_BAGIAN: Record<JenisBagian, Wilayah> = { atasan: BODI_ATAS, bawahan: BODI_BAWAH, utuh: BODI_UTUH };

/** "Produk benar": the dominant colour of the body area vs each product's main colour. */
export function nilaiProduk(frames: Bingkai[], target: { bagian: JenisBagian; hex: string | null; nama: string }[]): HasilNilai {
  const ukur = target.filter((t) => warnaDariHex(t.hex));
  if (!ukur.length) return netral('Warna produk belum diketahui, jadi belum bisa dibandingkan');
  const alasan: string[] = [];
  const skor: number[] = [];
  for (const t of ukur) {
    const dom = warnaDominan(frames, [WILAYAH_BAGIAN[t.bagian]]);
    if (!dom) {
      skor.push(70);
      continue;
    }
    const s = Math.round(100 * Math.max(0, 1 - jarakWarna(dom, warnaDariHex(t.hex)!) / 0.45));
    skor.push(s);
    if (s < 80) alasan.push(`Warna ${t.nama || 'produk'} di video kurang sama dengan fotonya`);
  }
  return { skor: Math.round(skor.reduce((a, b) => a + b, 0) / skor.length), alasan };
}

const PINGGIR: Wilayah[] = [
  { x0: 0, y0: 0, x1: 0.18, y1: 1 },
  { x0: 0.82, y0: 0, x1: 1, y1: 1 },
  { x0: 0, y0: 0, x1: 1, y1: 0.12 },
];
/** "Lokasi konsisten": colours along the frame edges (background) vs the location picture's edges. */
export function nilaiLokasi(frames: Bingkai[], lokasi: Bingkai | null): HasilNilai {
  if (!lokasi) return netral('Gambar lokasi belum ada, jadi belum bisa dibandingkan');
  const k = irisan(histogram(frames, PINGGIR), histogram([lokasi], PINGGIR));
  const skor = skala(k, 0.2, 0.8);
  return { skor, alasan: skor < 80 ? ['Latar di video kurang mirip dengan gambar lokasi'] : [] };
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
};
/** "Gambar bersih": sudden jumps, brightness flicker and dark / empty frames. */
export function nilaiBersih(frames: Bingkai[]): HasilNilai {
  const alasan: string[] = [];
  let penalti = 0;
  const gelap = frames.filter((f) => terang(f) < 0.05 || sebaran(f) < 0.012).length;
  if (gelap) {
    penalti += 25 * gelap;
    alasan.push(gelap === 1 ? 'Ada bagian video yang gelap atau kosong' : `Ada ${gelap} bagian video yang gelap atau kosong`);
  }
  if (frames.length >= 3) {
    const beda: number[] = [];
    const lum: number[] = frames.map((f) => terang(f));
    for (let i = 1; i < frames.length; i++) beda.push(bedaBingkai(frames[i - 1]!, frames[i]!));
    const med = median(beda);
    const lompat = beda.filter((d) => d > Math.max(0.3, 3 * med)).length;
    const kedip = lum.slice(1).filter((l, i) => Math.abs(l - lum[i]!) > 0.2).length;
    if (lompat) {
      penalti += 20 * lompat;
      alasan.push(lompat === 1 ? 'Ada gambar yang tiba-tiba melompat' : `Ada ${lompat} kali gambar tiba-tiba melompat`);
    }
    if (kedip) {
      penalti += 10 * kedip;
      alasan.push('Ada kedipan terang-gelap');
    }
  }
  return { skor: clamp(100 - penalti, 0, 100), alasan };
}
