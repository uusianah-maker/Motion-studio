/**
 * Test helpers of team gerak-qc-gabung: tiny REAL media made with FFmpeg (lavfi, 1-2 s, low
 * priority via core runFfmpeg) and a seeded Motion Transfer v2 project (transfer job, reference
 * video, variations, approved scene pictures, character, location, products). Tests only.
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { StorageService, runFfmpeg } from '../../src/core.js';
import { matchPath } from '../../src/app.js';
import { engineJobDir } from '../../src/core.js';
import {
  ARAH_BADAN,
  MT2_GAMBAR_KOSONG,
  type Mt2GambarAdegan,
  type Mt2Karakter,
  type Mt2Potongan,
  type Mt2Produk,
  type Mt2ProyekInti,
  type Mt2PustakaLokasi,
  type Mt2Variasi,
  SUDUT_MUKA,
} from '../../src/mt2/kontrak.js';
import {
  fileKarakter,
  fileLokasi,
  fileProyek,
  gambarAdeganPath,
  gambarKarakterPath,
  gambarLokasiPath,
  simpanBerkas,
  tulisJson,
} from '../../src/mt2/simpan.js';
import type { Mt2Uji } from './bantu.js';

/**
 * Tiny media is the same every time, so each one is made by FFmpeg only once per test process and then
 * copied from memory. Under low priority and many parallel test files, a fresh FFmpeg run per test is what
 * made the suites slow enough to hit the time limit.
 */
const ingat = new Map<string, Promise<Buffer>>();
async function sekali(kunci: string, file: string, buat: () => Promise<unknown>): Promise<Buffer> {
  let b = ingat.get(kunci);
  if (!b) {
    b = (async () => {
      await buat();
      return fsp.readFile(file);
    })();
    ingat.set(kunci, b);
    b.catch(() => ingat.delete(kunci));
  }
  const bytes = await b;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, bytes);
  return Buffer.from(bytes);
}

const ffmpeg = (cwd: string, args: string[]) => runFfmpeg(['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args], { cwd });

/** A real MP4 (H.264, 9:16-ish small, no audio) of `detik` seconds. */
export async function buatMp4(file: string, detik = 1.5, o: { warna?: string; pola?: 'testsrc' | 'hitam' } = {}): Promise<Buffer> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const src = o.pola === 'hitam' ? `color=c=black:s=144x256:r=15:d=${detik}` : `testsrc=s=144x256:r=15:d=${detik}`;
  return sekali(`mp4|${src}`, file, () => ffmpeg(path.dirname(file), ['-f', 'lavfi', '-i', src, '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-pix_fmt', 'yuv420p', file]));
}
/** A real AAC audio file of `detik` seconds. */
export async function buatM4a(file: string, detik = 6): Promise<Buffer> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  return sekali(`m4a|${detik}`, file, () => ffmpeg(path.dirname(file), ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${detik}`, '-c:a', 'aac', '-threads', '1', file]));
}
/** A real PNG filled with one colour ("0xRRGGBB"). */
export async function buatPng(file: string, warna = '0x808080', ukuran = '96x96'): Promise<Buffer> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  return sekali(`png|${warna}|${ukuran}`, file, () => ffmpeg(path.dirname(file), ['-f', 'lavfi', '-i', `color=c=${warna}:s=${ukuran}`, '-frames:v', '1', file]));
}

/** Run a GET route with custom request headers (e.g. Range) and read the streamed answer. */
export async function ambil(t: Mt2Uji, url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, unknown>; bytes: Buffer }> {
  const u = new URL(url, 'http://127.0.0.1');
  const hit = t.mt2.routes.map((r) => ({ r, params: matchPath(r.path, u.pathname) })).find((m) => m.params && m.r.method === 'GET');
  if (!hit) throw new Error(`rute tidak ada: GET ${u.pathname}`);
  const req = Object.assign(Readable.from([]), { headers });
  const kirim: { status: number; headers: Record<string, unknown>; chunks: Buffer[] } = { status: 0, headers: {}, chunks: [] };
  const res = Object.assign(
    new Writable({
      write(c, _e, cb) {
        kirim.chunks.push(Buffer.from(c as Buffer));
        cb();
      },
    }),
    {
      headersSent: false,
      writeHead(status: number, h: Record<string, unknown>) {
        kirim.status = status;
        kirim.headers = h;
        (this as { headersSent: boolean }).headersSent = true;
        return this;
      },
      setHeader() {},
    },
  );
  await hit.r.handle({ req, res, url: u, params: hit.params!, actor: 'user', user: null, role: 'owner', ws: t.ws, svc: null } as never);
  await new Promise((r) => setImmediate(r));
  return { status: kirim.status, headers: kirim.headers, bytes: Buffer.concat(kirim.chunks) };
}

/** Poll until `cek` is true (max `ms`). */
export async function tunggu(cek: () => Promise<boolean> | boolean, ms = 45_000): Promise<void> {
  const akhir = Date.now() + ms;
  while (Date.now() < akhir) {
    if (await cek()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('tunggu: kondisi tidak tercapai');
}

export const PROYEK = 'p1';
export const BRAND = 'brand1';
export const JOB = 'AYS-20261215-001';

export interface Ladang {
  mp4: Buffer;
  /** Names of every scene key seeded per variation. */
  kunci: string[];
  variasi: string[];
  karakter_id: string;
  lokasi_id: string;
  referensi: { media_id: string; version_id: string };
}

const sudutKosong = () => Object.fromEntries(SUDUT_MUKA.map((s) => [s, { ...MT2_GAMBAR_KOSONG, kemiripan: null }])) as Mt2Karakter['muka'];
const badanKosong = () => Object.fromEntries(ARAH_BADAN.map((a) => [a, { ...MT2_GAMBAR_KOSONG }])) as Mt2Karakter['badan'];
const siap = { ...MT2_GAMBAR_KOSONG, status: 'siap' as const, sumber: 'mesin' as const, mesin: 'gpt_image' as const, model: 'gpt-image-1', versi: 1, diubah_at: 1 };

/**
 * Seed project `p1` of brand `brand1`: transfer job (3 scenes of 2 s; the job `siap`), a real reference
 * video imported as media, proyek.json, variasi v1..vN active, a picture per scene approved,
 * a character with a ready face, a location picture and two products with colours.
 */
export async function semai(t: Mt2Uji, o: { variasi?: number; adegan?: number; durasiTarget?: number | null } = {}): Promise<Ladang> {
  const nVar = o.variasi ?? 2;
  const nAd = o.adegan ?? 2;
  const ws = t.ws;
  const mp4 = await buatMp4(path.join(t.dir, 'bahan', 'dasar.mp4'), 1.5);

  // transfer job of step 1
  const jdir = engineJobDir(ws, PROYEK, JOB);
  await fsp.mkdir(path.join(jdir, 'out', 'adegan'), { recursive: true });
  await tulisJson(path.join(jdir, 'status.json'), { schema: 'engine-status/1', job_id: JOB, project_id: PROYEK, mode: 'transfer', state: 'siap', tahap: 'selesai', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: 2, exit_code: 0, alasan: null, lease_id: null });
  const adeganJob = Array.from({ length: nAd }, (_, i) => ({ no: i + 1, dari: i * 0.5, sampai: i * 0.5 + 1, durasi: 2, gambar: `adegan/a${i + 1}.png`, prompt_gambar: `gambar ${i + 1}`, prompt_gerak: `Gerakkan pelan adegan ${i + 1}` }));
  await tulisJson(path.join(jdir, 'out', 'transfer.json'), { schema: 'engine-transfer/1', referensi: 'contoh.mp4', durasi: nAd * 2, produk: 'Set', catatan: '', adegan: adeganJob });

  // reference video as project media
  const ref = path.join(t.dir, 'bahan', 'contoh.mp4');
  await fsp.writeFile(ref, mp4);
  const imp = await new StorageService(ws).importMedia({ sourcePath: ref, scope: { kind: 'project', project_id: PROYEK }, display_name: 'contoh.mp4', actor: 'user' });
  const referensi = { media_id: imp.media.media_id, version_id: imp.version.version_id };

  const kunci = Array.from({ length: nAd }, (_, i) => `a${i + 1}`);
  const variasi = Array.from({ length: nVar }, (_, i) => `v${i + 1}`);
  const karakter_id = 'k-uji';
  const lokasi_id = 'l-uji';

  const inti: Mt2ProyekInti = {
    schema: 'mt2-proyek/1',
    project_id: PROYEK,
    brand_id: BRAND,
    revision: 1,
    transfer_job_id: JOB,
    referensi,
    durasi_contoh: nAd * 2,
    durasi_target: o.durasiTarget ?? null,
    karakter_id,
    lokasi_ids: [lokasi_id],
    mesin_gambar: 'gpt_image',
    created_at: 1,
    updated_at: 1,
  };
  await tulisJson(fileProyek(ws, PROYEK, 'proyek'), inti);

  const produk: Mt2Produk[] = [
    { produk_id: 'pr-atas', nama: 'Kemeja putih', jenis: 'atasan', jenis_sumber: 'mesin', yakin: 0.9, asal: 'upload', katalog: null, warna_utama: '#f0f0f0', gambar: siap, created_at: 1 },
    { produk_id: 'pr-bawah', nama: 'Celana biru', jenis: 'bawahan', jenis_sumber: 'mesin', yakin: 0.9, asal: 'upload', katalog: null, warna_utama: '#1f3a8a', gambar: siap, created_at: 1 },
  ];
  await tulisJson(fileProyek(ws, PROYEK, 'produk'), produk);

  const vs: Mt2Variasi[] = variasi.map((v) => ({ variasi_id: v, karakter_id, atasan_id: 'pr-atas', bawahan_id: 'pr-bawah', lain_id: null, lokasi_id, aktif: true, asal: 'mesin' }));
  await tulisJson(fileProyek(ws, PROYEK, 'variasi'), vs);

  const adegan: Mt2GambarAdegan[] = [];
  const gambar = await buatPng(path.join(t.dir, 'bahan', 'adegan.png'), '0x6a7a9a', '96x160');
  for (const v of variasi) {
    for (let i = 0; i < nAd; i++) {
      adegan.push({ variasi_id: v, adegan_id: String(i + 1), kunci: kunci[i]!, gambar: { ...siap }, keputusan: 'setuju', prompt: 'p' });
      await simpanBerkas(gambarAdeganPath(ws, PROYEK, v, kunci[i]!), gambar);
    }
  }
  await tulisJson(fileProyek(ws, PROYEK, 'adegan'), adegan);

  // character with ready face pictures + a location picture
  const kar: Mt2Karakter = {
    schema: 'mt2-karakter/1',
    karakter_id,
    brand_id: BRAND,
    nama: 'Sinta',
    persetujuan_talent: true,
    foto_asli: { ...siap },
    muka: { ...sudutKosong(), depan: { ...siap, kemiripan: 80 } },
    badan: badanKosong(),
    atribut: { bentuk: 'sedang', tinggi_cm: 160, rambut: 'panjang_lurus', catatan: '' },
    kemiripan_rata: 80,
    status: 'draf',
    dipakai: 0,
    revision: 1,
    created_at: 1,
    updated_at: 1,
  };
  await tulisJson(fileKarakter(ws, BRAND, karakter_id), kar);
  const muka = await buatPng(path.join(t.dir, 'bahan', 'muka.png'), '0xd9a98c', '96x96');
  await simpanBerkas(gambarKarakterPath(ws, BRAND, karakter_id, 'asli'), muka);
  await simpanBerkas(gambarKarakterPath(ws, BRAND, karakter_id, 'muka', 'depan'), muka);
  const pustaka: Mt2PustakaLokasi = {
    schema: 'mt2-lokasi/1',
    brand_id: BRAND,
    revision: 1,
    lokasi: [{ lokasi_id, nama: 'Kamar hotel', jenis: 'dalam', asal: 'upload', preset_id: null, prompt: '', gambar: { ...siap }, favorit: false, created_at: 1 }],
  };
  await tulisJson(fileLokasi(ws, BRAND), pustaka);
  await simpanBerkas(gambarLokasiPath(ws, BRAND, lokasi_id), await buatPng(path.join(t.dir, 'bahan', 'lokasi.png'), '0xc8c8c8', '96x160'));

  return { mp4, kunci, variasi, karakter_id, lokasi_id, referensi };
}

/** Seed ready clips (potongan.json + klip files) for every seeded scene; optionally approved in qc.json. */
export async function semaiKlip(t: Mt2Uji, lad: Ladang, o: { setuju?: boolean | string[]; kecuali?: string[]; berkas?: Buffer } = {}): Promise<void> {
  const { fileProyek: fp, klipPath: kp } = await import('../../src/mt2/simpan.js');
  const pot: Mt2Potongan[] = [];
  const qc: Record<string, unknown> = {};
  for (const v of lad.variasi) {
    for (const k of lad.kunci) {
      const id = `${v}/${k}`;
      if (o.kecuali?.includes(id)) continue;
      await simpanBerkas(kp(t.ws, PROYEK, v, k), o.berkas ?? lad.mp4);
      pot.push({ variasi_id: v, adegan_id: k.slice(1), kunci: k, status: 'siap', sumber: 'mesin', model: 'omni-1.2', versi: 1, durasi: 1.5, alasan: null, qc: null, keputusan: 'belum', diubah_at: 1 });
      if (o.setuju === true || (Array.isArray(o.setuju) && o.setuju.includes(id))) {
        qc[id] = { versi: 1, qc: { total: 90, nilai: { wajah: 90, produk: 90, gerak: 90, bersih: 90, lokasi: 90 }, alasan: [], cara: 'lokal', dinilai_at: 1 }, keputusan: 'setuju', catatan: null, diubah_at: 1 };
      }
    }
  }
  await tulisJson(fp(t.ws, PROYEK, 'potongan'), pot);
  await tulisJson(fp(t.ws, PROYEK, 'qc'), qc);
}
