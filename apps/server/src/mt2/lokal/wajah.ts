import { spawn } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { ffmpegBin } from '../../../../../packages/core/dist/storage/ffmpeg.js';
import { lowerPriority } from '../../../../../packages/core/dist/storage/priority.js';

/**
 * Motion Transfer v2 — local face likeness (team kunci-karakter-lokasi; DESAIN-TEKNIS §4.1).
 * No AI and no network: the central face area of two pictures is shrunk to 32x32 and compared by
 * (1) colour histogram (skin / hair tone), (2) grey structure and (3) edge structure. Rough on purpose:
 * a side view of the same person scores lower than a front view and is shown as is.
 * PNG is decoded in-process; JPEG / WebP go through FFmpeg (low priority) which hands back a PNG.
 */
export interface Sidik {
  /** 32x32 grey, 0..255. */
  abu: Float32Array;
  /** 32x32 edge strength. */
  tepi: Float32Array;
  /** 3 channels x 16 bins, each channel sums to 1. */
  hist: Float32Array;
}

const N = 32;
const BIN = 16;

interface Piksel {
  w: number;
  h: number;
  /** rgb24, w*h*3 */
  rgb: Uint8Array;
}

/** Minimal PNG decoder: 8/16-bit, grey / rgb / palette / +alpha, no interlace. null = cannot decode. */
export function dekodePng(b: Buffer): Piksel | null {
  try {
    if (b.length < 33 || !b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return null;
    let pos = 8;
    let w = 0;
    let h = 0;
    let depth = 0;
    let tipe = 0;
    let interlace = 0;
    let palet: Buffer | null = null;
    const idat: Buffer[] = [];
    while (pos + 8 <= b.length) {
      const len = b.readUInt32BE(pos);
      const nama = b.toString('latin1', pos + 4, pos + 8);
      const data = b.subarray(pos + 8, pos + 8 + len);
      if (data.length < len) return null;
      if (nama === 'IHDR') {
        w = data.readUInt32BE(0);
        h = data.readUInt32BE(4);
        depth = data[8]!;
        tipe = data[9]!;
        interlace = data[12]!;
      } else if (nama === 'PLTE') palet = Buffer.from(data);
      else if (nama === 'IDAT') idat.push(Buffer.from(data));
      else if (nama === 'IEND') break;
      pos += 12 + len;
    }
    if (!w || !h || w > 8192 || h > 8192 || interlace !== 0 || (depth !== 8 && depth !== 16)) return null;
    const kanal = tipe === 0 ? 1 : tipe === 2 ? 3 : tipe === 3 ? 1 : tipe === 4 ? 2 : tipe === 6 ? 4 : 0;
    if (!kanal || (tipe === 3 && (!palet || depth !== 8))) return null;
    const bpp = (kanal * depth) / 8;
    const baris = w * bpp;
    const raw = inflateSync(Buffer.concat(idat));
    if (raw.length < (baris + 1) * h) return null;
    const px = Buffer.alloc(baris * h);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (baris + 1)]!;
      const src = y * (baris + 1) + 1;
      const dst = y * baris;
      for (let x = 0; x < baris; x++) {
        const a = x >= bpp ? px[dst + x - bpp]! : 0;
        const up = y > 0 ? px[dst - baris + x]! : 0;
        const c = x >= bpp && y > 0 ? px[dst - baris + x - bpp]! : 0;
        let v = raw[src + x]!;
        if (f === 1) v += a;
        else if (f === 2) v += up;
        else if (f === 3) v += (a + up) >> 1;
        else if (f === 4) {
          const p = a + up - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
        } else if (f !== 0) return null;
        px[dst + x] = v & 255;
      }
    }
    const rgb = new Uint8Array(w * h * 3);
    const langkah = depth / 8;
    for (let i = 0; i < w * h; i++) {
      const o = i * bpp;
      const at = (k: number) => px[o + k * langkah]!;
      let r: number;
      let g: number;
      let bl: number;
      if (tipe === 0 || tipe === 4) r = g = bl = at(0);
      else if (tipe === 3) {
        const idx = px[o]! * 3;
        r = palet![idx] ?? 0;
        g = palet![idx + 1] ?? 0;
        bl = palet![idx + 2] ?? 0;
      } else {
        r = at(0);
        g = at(1);
        bl = at(2);
      }
      rgb[i * 3] = r;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = bl;
    }
    return { w, h, rgb };
  } catch {
    return null;
  }
}

/** JPEG / WebP → PNG through FFmpeg (shrunk to ≤ 512 px wide: plenty for a 32x32 comparison). */
function lewatFfmpeg(bytes: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let selesai = false;
    const fin = (v: Buffer | null) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(timer);
      resolve(v);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', 'pipe:0', '-frames:v', '1', '-vf', "scale='min(512,iw)':-2", '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return resolve(null);
    }
    lowerPriority(child);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fin(null);
    }, 30_000);
    const out: Buffer[] = [];
    child.stdout!.on('data', (d: Buffer) => out.push(d));
    child.on('error', () => fin(null));
    child.on('close', (code) => fin(code === 0 && out.length ? Buffer.concat(out) : null));
    child.stdin!.on('error', () => undefined);
    child.stdin!.end(bytes);
  });
}

const mime = (b: Buffer): 'png' | 'lain' => (b.length >= 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' ? 'png' : 'lain');

async function ambilPiksel(bytes: Buffer): Promise<Piksel | null> {
  if (bytes.length < 16) return null;
  if (mime(bytes) === 'png') return dekodePng(bytes);
  const png = await lewatFfmpeg(bytes);
  return png ? dekodePng(png) : null;
}

/** The central face area, shrunk to 32x32 by box averaging. */
function kecilkan(p: Piksel): { rgb: Float32Array } {
  const x0 = Math.floor(p.w * 0.2);
  const x1 = Math.max(x0 + 1, Math.floor(p.w * 0.8));
  const y0 = Math.floor(p.h * 0.1);
  const y1 = Math.max(y0 + 1, Math.floor(p.h * 0.7));
  const rgb = new Float32Array(N * N * 3);
  for (let j = 0; j < N; j++) {
    const ya = y0 + Math.floor(((y1 - y0) * j) / N);
    const yb = Math.max(ya + 1, y0 + Math.floor(((y1 - y0) * (j + 1)) / N));
    for (let i = 0; i < N; i++) {
      const xa = x0 + Math.floor(((x1 - x0) * i) / N);
      const xb = Math.max(xa + 1, x0 + Math.floor(((x1 - x0) * (i + 1)) / N));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = ya; y < yb && y < p.h; y++)
        for (let x = xa; x < xb && x < p.w; x++) {
          const o = (y * p.w + x) * 3;
          r += p.rgb[o]!;
          g += p.rgb[o + 1]!;
          b += p.rgb[o + 2]!;
          n++;
        }
      const k = (j * N + i) * 3;
      const d = n || 1;
      rgb[k] = r / d;
      rgb[k + 1] = g / d;
      rgb[k + 2] = b / d;
    }
  }
  return { rgb };
}

/** Fingerprint of one picture; null when it cannot be decoded. */
export async function sidikWajah(bytes: Buffer): Promise<Sidik | null> {
  const p = await ambilPiksel(bytes);
  if (!p) return null;
  const { rgb } = kecilkan(p);
  const abu = new Float32Array(N * N);
  const hist = new Float32Array(3 * BIN);
  for (let i = 0; i < N * N; i++) {
    const r = rgb[i * 3]!;
    const g = rgb[i * 3 + 1]!;
    const b = rgb[i * 3 + 2]!;
    abu[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    hist[Math.min(BIN - 1, Math.floor((r / 256) * BIN))]! += 1 / (N * N);
    hist[BIN + Math.min(BIN - 1, Math.floor((g / 256) * BIN))]! += 1 / (N * N);
    hist[2 * BIN + Math.min(BIN - 1, Math.floor((b / 256) * BIN))]! += 1 / (N * N);
  }
  const tepi = new Float32Array(N * N);
  for (let y = 1; y < N - 1; y++)
    for (let x = 1; x < N - 1; x++) {
      const at = (xx: number, yy: number) => abu[yy * N + xx]!;
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      tepi[y * N + x] = Math.hypot(gx, gy);
    }
  return { abu, tepi, hist };
}

function korelasi(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i]!;
    mb += b[i]!;
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i]! - ma;
    const db = b[i]! - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  if (saa < 1e-6 || sbb < 1e-6) return saa < 1e-6 && sbb < 1e-6 && Math.abs(ma - mb) < 8 ? 1 : 0;
  return sab / Math.sqrt(saa * sbb);
}

/** 0–100 likeness of two fingerprints (identical pictures = 100). */
export function bandingkanSidik(a: Sidik, b: Sidik): number {
  let hs = 0;
  for (let i = 0; i < a.hist.length; i++) hs += Math.min(a.hist[i]!, b.hist[i]!);
  hs /= 3;
  const ca = Math.max(0, korelasi(a.abu, b.abu));
  const ce = Math.max(0, korelasi(a.tepi, b.tepi));
  const skor = 100 * (0.4 * hs + 0.3 * ca + 0.3 * ce);
  return Math.max(0, Math.min(100, Math.round(skor)));
}

/** Likeness of `sudut` to `asli` (0–100); null when either picture cannot be read. */
export async function kemiripanWajah(asli: Buffer | Sidik, sudut: Buffer): Promise<number | null> {
  const a = Buffer.isBuffer(asli) ? await sidikWajah(asli) : asli;
  const b = await sidikWajah(sudut);
  return a && b ? bandingkanSidik(a, b) : null;
}
