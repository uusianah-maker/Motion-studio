import { spawn } from 'node:child_process';
import { ffmpegBin } from '../../../../../packages/core/dist/storage/ffmpeg.js';
import { lowerPriority } from '../../../../../packages/core/dist/storage/priority.js';
import type { Mt2JenisProduk } from '../kontrak.js';

/**
 * Motion Transfer v2 — local product recognition (no AI, no network). Two clues:
 *  1. words in the file name (kemeja, celana, gamis, …);
 *  2. the picture shape: the product is cut from its plain background and measured (height / width,
 *     two legs at the bottom). A guess comes with `yakin` 0–1; the team can always fix it by hand.
 * Also measures the main colour ("#rrggbb") for the QC value "produk benar".
 */

const KATA: Record<Mt2JenisProduk, string[]> = {
  atasan: ['kemeja', 'blouse', 'blus', 'atasan', 'kaos', 'tshirt', 'shirt', 'tee', 'top', 'outer', 'cardigan', 'kardigan', 'sweater', 'hoodie', 'jaket', 'vest', 'rompi', 'tunik', 'tunic', 'polo', 'crop', 'knit', 'rajut'],
  bawahan: ['celana', 'kulot', 'culotte', 'rok', 'jeans', 'jean', 'pants', 'trouser', 'skirt', 'legging', 'cutbray', 'cargo', 'chino', 'short', 'bawahan', 'sirwal'],
  terusan: ['gamis', 'dress', 'terusan', 'jumpsuit', 'abaya', 'overall', 'gaun', 'longdress', 'midi', 'maxi', 'kaftan', 'daster'],
  lain: ['tas', 'sepatu', 'sandal', 'hijab', 'kerudung', 'jilbab', 'pashmina', 'syal', 'scarf', 'topi', 'aksesoris', 'kacamata', 'ikat', 'belt', 'setelan', 'set', 'jam', 'kalung', 'gelang'],
};
/** Short words ("tas", "top") only count as a whole word of the file name, long ones anywhere in it. */
const PENDEK = 4;

export function tebakDariNama(nama: string): Mt2JenisProduk | null {
  const dasar = nama.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '');
  const kata = dasar.split(/[^a-z]+/).filter(Boolean);
  const padat = kata.join('');
  const skor: Record<Mt2JenisProduk, number> = { atasan: 0, bawahan: 0, terusan: 0, lain: 0 };
  for (const [jenis, daftar] of Object.entries(KATA) as [Mt2JenisProduk, string[]][]) {
    for (const k of daftar) {
      if (k.length <= PENDEK ? kata.includes(k) : padat.includes(k)) skor[jenis] += k.length;
    }
  }
  const urut = (Object.entries(skor) as [Mt2JenisProduk, number][]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  return urut[0]?.[0] ?? null;
}

export interface AnalisaGambar {
  lebar: number;
  tinggi: number;
  /** Height / width of the product's bounding box in the real picture. */
  rasio: number;
  /** Share of the product's box that the product fills (0–1). */
  isi: number;
  /** The bottom of the product is split into two legs (trousers). */
  terbelah: boolean;
  warna: string | null;
}

const N = 64;
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;

function jalankan(args: string[], masuk: Buffer, batasMs: number): Promise<{ out: Buffer; err: string; code: number | null }> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(ffmpegBin(), args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      resolve({ out: Buffer.alloc(0), err: '', code: null });
      return;
    }
    lowerPriority(child);
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), batasMs);
    child.stdout!.on('data', (c: Buffer) => out.push(c));
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (d: string) => {
      err = (err + d).slice(-4000);
    });
    child.stdin!.on('error', () => undefined);
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ out: Buffer.alloc(0), err, code: null });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ out: Buffer.concat(out), err, code });
    });
    child.stdin!.end(masuk);
  });
}

/** Decode a picture to 64×64 RGBA with FFmpeg (low priority); null when it cannot be decoded. */
export async function bacaPiksel(bytes: Buffer): Promise<{ lebar: number; tinggi: number; rgba: Buffer } | null> {
  const r = await jalankan(['-hide_banner', '-nostdin', '-v', 'info', '-i', 'pipe:0', '-frames:v', '1', '-vf', `scale=${N}:${N}:flags=area`, '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], bytes, 30_000);
  if (r.code !== 0 || r.out.length < N * N * 4) return null;
  const m = /Video: [^\n]*?, (\d{2,5})x(\d{2,5})/.exec(r.err);
  if (!m) return null;
  return { lebar: Number(m[1]), tinggi: Number(m[2]), rgba: r.out.subarray(0, N * N * 4) };
}

/** Measure the product in a picture (plain background assumed: the border colour). */
export async function analisaGambar(bytes: Buffer): Promise<AnalisaGambar | null> {
  const p = await bacaPiksel(bytes);
  if (!p) return null;
  // Composite on white (transparent PNG cut-outs).
  const rgb = new Uint8Array(N * N * 3);
  for (let i = 0; i < N * N; i++) {
    const a = p.rgba[i * 4 + 3]! / 255;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(p.rgba[i * 4 + c]! * a + 255 * (1 - a));
  }
  const at = (x: number, y: number): [number, number, number] => [rgb[(y * N + x) * 3]!, rgb[(y * N + x) * 3 + 1]!, rgb[(y * N + x) * 3 + 2]!];
  const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
  const ring: [number, number, number][] = [];
  for (let i = 0; i < N; i++) ring.push(at(i, 0), at(i, N - 1), at(0, i), at(N - 1, i));
  const bg = [0, 1, 2].map((c) => median(ring.map((px) => px[c]!)));
  const jauh = (px: [number, number, number]) => Math.max(Math.abs(px[0] - bg[0]!), Math.abs(px[1] - bg[1]!), Math.abs(px[2] - bg[2]!)) > 36;

  const fg = new Uint8Array(N * N);
  let jumlah = 0;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      if (jauh(at(x, y))) {
        fg[y * N + x] = 1;
        jumlah++;
      }
  // A flat single-colour picture has no "background": the whole picture is the product.
  const semua = jumlah < N * N * 0.02;
  if (semua) {
    fg.fill(1);
    jumlah = N * N;
  }
  const kolom = new Array<number>(N).fill(0);
  const baris = new Array<number>(N).fill(0);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      if (fg[y * N + x]) {
        kolom[x]!++;
        baris[y]!++;
      }
  const ada = (a: number[]) => a.map((n, i) => (n >= 2 ? i : -1)).filter((i) => i >= 0);
  const xs = ada(kolom);
  const ys = ada(baris);
  const x0 = xs[0] ?? 0;
  const x1 = xs[xs.length - 1] ?? N - 1;
  const y0 = ys[0] ?? 0;
  const y1 = ys[ys.length - 1] ?? N - 1;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const rasio = ((bh / N) * p.tinggi) / ((bw / N) * p.lebar);
  const isi = jumlah / (bw * bh);

  // Two legs: in most rows of the bottom quarter the middle of the product is background.
  let terbelah = false;
  if (!semua && bh >= 12) {
    const dari = Math.max(y0, y1 - Math.floor(bh * 0.25));
    let belah = 0;
    let total = 0;
    for (let y = dari; y <= y1; y++) {
      total++;
      const tengah = Math.round((x0 + x1) / 2);
      const lebarCelah = Math.max(1, Math.round(bw * 0.05));
      let kosong = true;
      for (let x = tengah - lebarCelah; x <= tengah + lebarCelah; x++) if (fg[y * N + x]) kosong = false;
      let kiri = false;
      let kanan = false;
      for (let x = x0; x < tengah - lebarCelah; x++) if (fg[y * N + x]) kiri = true;
      for (let x = tengah + lebarCelah + 1; x <= x1; x++) if (fg[y * N + x]) kanan = true;
      if (kosong && kiri && kanan) belah++;
    }
    terbelah = total > 0 && belah / total >= 0.6;
  }

  // Main colour: the fullest 16×16×16 colour bucket among product pixels, averaged.
  const wadah = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < N * N; i++) {
    if (!fg[i]) continue;
    const r = rgb[i * 3]!;
    const g = rgb[i * 3 + 1]!;
    const b = rgb[i * 3 + 2]!;
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const w = wadah.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    w.n++;
    w.r += r;
    w.g += g;
    w.b += b;
    wadah.set(k, w);
  }
  let terbaik: { n: number; r: number; g: number; b: number } | null = null;
  for (const w of wadah.values()) if (!terbaik || w.n > terbaik.n) terbaik = w;
  return { lebar: p.lebar, tinggi: p.tinggi, rasio: Math.round(rasio * 100) / 100, isi: Math.round(isi * 100) / 100, terbelah, warna: terbaik ? hex(terbaik.r / terbaik.n, terbaik.g / terbaik.n, terbaik.b / terbaik.n) : null };
}

/** The shape clue alone (null = cannot tell). */
export function tebakDariBentuk(a: AnalisaGambar): { jenis: Mt2JenisProduk; yakin: number } | null {
  if (a.terbelah && a.rasio >= 1.1) return { jenis: 'bawahan', yakin: 0.7 };
  if (a.rasio <= 1.05) return { jenis: 'atasan', yakin: 0.6 };
  if (a.rasio >= 1.9) return { jenis: 'terusan', yakin: 0.5 };
  return a.rasio < 1.3 ? { jenis: 'atasan', yakin: 0.45 } : { jenis: 'bawahan', yakin: 0.4 };
}

export interface TebakanProduk {
  jenis: Mt2JenisProduk;
  yakin: number;
  warna_utama: string | null;
  /** Short Indonesian reason (log / tooltip). */
  dasar: string;
}

/** Name words + picture shape → jenis, confidence, colour. Never throws. */
export async function kenaliProduk(namaFile: string, bytes: Buffer): Promise<TebakanProduk> {
  const nama = tebakDariNama(namaFile);
  const a = await analisaGambar(bytes).catch(() => null);
  const bentuk = a ? tebakDariBentuk(a) : null;
  const warna_utama = a?.warna ?? null;
  if (nama) {
    if (!bentuk) return { jenis: nama, yakin: 0.9, warna_utama, dasar: 'dari nama file' };
    if (bentuk.jenis === nama) return { jenis: nama, yakin: 0.97, warna_utama, dasar: 'nama file dan bentuk gambar sama-sama menunjuk ini' };
    return { jenis: nama, yakin: 0.75, warna_utama, dasar: 'dari nama file (bentuk gambar tampak lain)' };
  }
  if (bentuk) return { jenis: bentuk.jenis, yakin: bentuk.yakin, warna_utama, dasar: 'dari bentuk gambar' };
  return { jenis: 'lain', yakin: 0.2, warna_utama, dasar: 'tidak bisa dikenali, mohon pilih sendiri' };
}
