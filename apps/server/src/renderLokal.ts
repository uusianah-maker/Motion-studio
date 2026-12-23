import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fsp } from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { RequestContext, Route } from './app.js';
import type { BebanGate } from './beban.js';
import { type EncodeJob, StorageError, runFfmpeg } from './core.js';
import { ApiError } from './errors.js';
import { readJsonBody } from './http.js';
import { type StreamSigner, createStreamSigner, sendBytes } from './stream.js';

/**
 * "Render di komputer ini" (owner, 23 Des): the heavy step of a render (FFmpeg encode) runs on the
 * team member's own Windows computer, in a small program (apps/agen-render). The server still
 * plans the render, checks the media, sets the loudness, verifies the metadata and saves the output.
 *
 *  - Pairing: the web page shows a one-time code (10 minutes); the program exchanges it for its own
 *    key. Only the SHA-256 of that key is stored. Removing the device, or the member, stops it.
 *  - The program only ever calls out (long poll); nothing on the member's computer listens.
 *  - A device gets renders of its own account only, and only files of the task it is holding.
 *  - Program closed / computer asleep / it failed: the server finishes that render itself.
 */
export const KODE_TTL_MS = 10 * 60_000;
export const AKTIF_MS = 45_000;
const HASIL_MAKS = 4 * 1024 ** 3;
const KODE_HURUF = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const UNDUH_TTL_MS = 60 * 60_000;
const UNDUH_SUBJEK = 'render-lokal:program';

interface Perangkat {
  id: string;
  nama: string;
  /** '' = local mode without Google login. */
  email: string;
  hash: string;
  dibuat: number;
}

interface Berkas {
  /** Name inside the job folder of the program (never a server path). */
  nama: string;
  abs: string;
  size: number;
  /** Set for source media: same key = same bytes, so the program can keep it for the next render. */
  kunci?: string;
}

interface Tugas {
  id: string;
  email: string;
  nama: string;
  dir: string;
  args: string[];
  berkas: Berkas[];
  total_ms: number;
  perangkat: string | null;
  /** Last sign of life of the device holding it, or when it was last possible to hand it out. */
  hidup: number;
  menerima: boolean;
  onTime: (ms: number) => void;
  selesai: () => void;
  pindah: (alasan: string) => void;
}

export interface RenderLokalOptions {
  stateDir: string;
  /** Is this account still a team member? Default: yes. */
  diizinkan?: (email: string) => boolean;
  gate?: BebanGate;
  /** Zip with the Windows program. Default: `<stateDir>/program/motion-render.zip`. */
  program?: string;
  signer?: StreamSigner;
  now?: () => number;
  /** Test seams. */
  tungguMs?: number;
  hilangMs?: number;
  cekMs?: number;
  pollMs?: number;
  cadangan?: (job: EncodeJob) => Promise<void>;
  onError?: (e: unknown) => void;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const sama = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const namaBersih = (raw: unknown) => (typeof raw === 'string' ? raw.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) : '') || 'Komputer';

/** Replace the server paths after `-i` by names in the job folder. Anything else absolute = refuse (never leak a path). */
export function argsUntukAgen(args: readonly string[], media: readonly string[]): { args: string[]; nama: Map<string, string> } {
  const nama = new Map(media.map((m, i) => [m, `masuk${i}${/^\.[a-z0-9]{1,5}$/i.test(path.extname(m)) ? path.extname(m).toLowerCase() : ''}`]));
  const keluar = args.map((a, i) => (args[i - 1] === '-i' ? (nama.get(a) ?? a) : a));
  if (keluar.some((a) => path.isAbsolute(a) || /^[a-z]:[\\/]/i.test(a) || a.includes('..'))) throw new Error('Rencana render memuat alamat server');
  return { args: keluar, nama };
}

export async function createRenderLokal(opts: RenderLokalOptions) {
  const now = opts.now ?? Date.now;
  const signer = opts.signer ?? createStreamSigner(now);
  const tungguMs = opts.tungguMs ?? 60_000;
  const hilangMs = opts.hilangMs ?? 90_000;
  const pollMs = opts.pollMs ?? 25_000;
  const file = path.join(opts.stateDir, 'render-lokal.json');
  const program = opts.program ?? path.join(opts.stateDir, 'program', 'motion-render.zip');
  const diizinkan = (email: string) => email === '' || (opts.diizinkan?.(email) ?? true);

  let perangkat: Perangkat[] = [];
  try {
    const raw = JSON.parse(await fsp.readFile(file, 'utf8')) as { perangkat?: Perangkat[] };
    perangkat = (raw.perangkat ?? []).filter((p) => typeof p.id === 'string' && typeof p.email === 'string' && /^[0-9a-f]{64}$/.test(p.hash));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') opts.onError?.(e);
  }
  let tulis: Promise<void> = Promise.resolve();
  const simpan = () =>
    (tulis = tulis
      .catch(() => undefined)
      .then(async () => {
        await fsp.mkdir(opts.stateDir, { recursive: true });
        const t = `${file}.${randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(t, JSON.stringify({ versi: 1, perangkat }, null, 2), { encoding: 'utf8', mode: 0o600 });
        await fsp.rename(t, file);
      }));

  const terakhir = new Map<string, number>();
  const kode = new Map<string, { email: string; sampai: number }>();
  let coba: number[] = [];
  const tugas = new Map<string, Tugas>();
  const penunggu = new Set<() => void>();
  const bangunkan = () => {
    for (const f of [...penunggu]) f();
  };

  const aktif = (p: Perangkat) => (terakhir.get(p.id) ?? 0) > now() - AKTIF_MS;
  const emailDari = (c: RequestContext) => c.user?.email.toLowerCase() ?? '';
  const siap = (email: string) => diizinkan(email) && perangkat.some((p) => p.email === email && aktif(p));

  function agen(c: RequestContext): Perangkat {
    const t = c.req.headers['x-motion-render'];
    const h = typeof t === 'string' && /^[0-9a-f]{64}$/.test(t) ? sha(t) : null;
    const p = h ? perangkat.find((x) => sama(x.hash, h)) : undefined;
    if (!p || !diizinkan(p.email)) throw new ApiError(401, 'UNAUTHORIZED', 'Komputer ini belum disambungkan atau sudah dilepas');
    terakhir.set(p.id, now());
    return p;
  }
  function pegang(c: RequestContext): Tugas {
    const p = agen(c);
    const t = tugas.get(c.params.tugas_id!);
    if (!t || t.perangkat !== p.id) throw new ApiError(404, 'NOT_FOUND', 'Tugas render ini sudah tidak ada');
    t.hidup = now();
    return t;
  }

  /** One encode for `email`: on their computer, or here when it does not answer. */
  async function encode(email: string, nama: string, job: EncodeJob, onPindah: () => void): Promise<void> {
    const diServer = async () => {
      onPindah();
      job.onTime(0);
      const lepas = opts.gate ? await opts.gate.acquire(job.signal) : null;
      try {
        await (opts.cadangan ? opts.cadangan(job) : runFfmpeg([...job.args], { cwd: job.dir, onTime: job.onTime, ...(job.signal ? { signal: job.signal } : {}) }));
      } finally {
        lepas?.();
      }
    };
    if (job.signal?.aborted) throw new StorageError('CANCELLED', 'Render dibatalkan');
    if (!siap(email)) return diServer();
    let siapkan: { args: string[]; berkas: Berkas[] };
    try {
      const { args, nama: namaMedia } = argsUntukAgen(job.args, job.media);
      const berkas: Berkas[] = [];
      for (const [abs, n] of namaMedia) {
        const st = await fsp.stat(abs);
        berkas.push({ nama: n, abs, size: st.size, kunci: sha(`${abs}|${st.size}|${st.mtimeMs}`) });
      }
      for (const e of await fsp.readdir(job.dir, { withFileTypes: true })) {
        if (!e.isFile() || e.name === 'out.mp4') continue;
        const abs = path.join(job.dir, e.name);
        berkas.push({ nama: e.name, abs, size: (await fsp.stat(abs)).size });
      }
      siapkan = { args, berkas };
    } catch (e) {
      opts.onError?.(e);
      return diServer();
    }
    const id = `tl_${randomBytes(12).toString('hex')}`;
    const hasil = await new Promise<'ok' | 'batal' | 'pindah'>((resolve) => {
      const t: Tugas = {
        id,
        email,
        nama,
        dir: job.dir,
        ...siapkan,
        total_ms: job.total_ms,
        perangkat: null,
        hidup: now(),
        menerima: false,
        onTime: job.onTime,
        selesai: () => tutup('ok'),
        pindah: (alasan) => {
          opts.onError?.(new Error(`Render lokal dipindah ke server: ${alasan}`));
          tutup('pindah');
        },
      };
      const batal = () => tutup('batal');
      const jam = setInterval(() => {
        if (t.menerima) return; // its bytes are arriving; the socket has its own idle limit
        if (t.perangkat) {
          if (now() - t.hidup > hilangMs) t.pindah('komputer tidak menjawab');
        } else if (siap(email)) t.hidup = now();
        else if (now() - t.hidup > tungguMs) t.pindah('program render ditutup');
      }, opts.cekMs ?? 3_000);
      jam.unref();
      const tutup = (r: 'ok' | 'batal' | 'pindah') => {
        if (!tugas.delete(id)) return;
        clearInterval(jam);
        job.signal?.removeEventListener('abort', batal);
        resolve(r);
      };
      tugas.set(id, t);
      job.signal?.addEventListener('abort', batal, { once: true });
      if (job.signal?.aborted) batal();
      bangunkan();
    });
    if (hasil === 'batal') throw new StorageError('CANCELLED', 'Render dibatalkan');
    if (hasil === 'pindah') await diServer();
  }

  const ambil = (p: Perangkat): Tugas | null => {
    // The program does one task at a time: asking again means it dropped the previous one (restart).
    for (const t of tugas.values()) if (t.perangkat === p.id && !t.menerima) return t;
    for (const t of tugas.values()) if (!t.perangkat && t.email === p.email) return t;
    return null;
  };

  const routes: Route[] = [
    // ---- web page (signed in) ----
    {
      method: 'GET',
      path: '/api/render-lokal',
      handle: async (c) => {
        const email = emailDari(c);
        const st = await fsp.stat(program).catch(() => null);
        return {
          siap: siap(email),
          perangkat: perangkat.filter((p) => p.email === email).map((p) => ({ id: p.id, nama: p.nama, aktif: aktif(p), dibuat: p.dibuat })),
          program: st?.isFile() ? { size: st.size } : null,
        };
      },
    },
    {
      method: 'POST',
      path: '/api/render-lokal/kode',
      handle: async (c) => {
        const email = emailDari(c);
        for (const [k, v] of kode) if (v.sampai < now() || v.email === email) kode.delete(k);
        let k = '';
        for (const b of randomBytes(32)) if (k.length < 8 && b < 248) k += KODE_HURUF[b % KODE_HURUF.length];
        const sampai = now() + KODE_TTL_MS;
        kode.set(k, { email, sampai });
        return { kode: `${k.slice(0, 4)}-${k.slice(4)}`, sampai };
      },
    },
    {
      method: 'POST',
      path: '/api/render-lokal/perangkat/:perangkat_id/lepas',
      handle: async (c) => {
        const email = emailDari(c);
        const p = perangkat.find((x) => x.id === c.params.perangkat_id && x.email === email);
        if (!p) throw new ApiError(404, 'NOT_FOUND', 'Komputer tidak ditemukan');
        perangkat = perangkat.filter((x) => x !== p);
        terakhir.delete(p.id);
        await simpan();
        for (const t of [...tugas.values()]) if (t.perangkat === p.id) t.pindah('komputer dilepas');
        return { ok: true };
      },
    },
    {
      method: 'GET',
      path: '/api/render-lokal/tautan',
      handle: async () => {
        if (!(await fsp.stat(program).catch(() => null))?.isFile()) throw new ApiError(404, 'NOT_FOUND', 'Program render belum tersedia di server');
        const { exp, sig } = signer.signSubjek(UNDUH_SUBJEK, UNDUH_TTL_MS);
        return { url: `/api/render-lokal/unduh?exp=${exp}&sig=${sig}` };
      },
    },
    {
      method: 'GET',
      path: '/api/render-lokal/unduh',
      public: true, // plain download link; the HMAC signature is the credential
      handle: async ({ req, res, url }) => {
        signer.verifySubjek(UNDUH_SUBJEK, url.searchParams.get('exp'), url.searchParams.get('sig'));
        const st = await fsp.stat(program).catch(() => null);
        if (!st?.isFile()) throw new ApiError(404, 'NOT_FOUND', 'Program render belum tersedia di server');
        await sendBytes(req, res, { size: st.size, mime: 'application/zip', headers: { 'Content-Disposition': 'attachment; filename="Motion-Render.zip"' }, open: async (r) => createReadStream(program, r ?? {}) });
        return undefined;
      },
    },
    // ---- the program (its own key in X-Motion-Render) ----
    {
      method: 'POST',
      path: '/api/render-lokal/agen/pasang',
      public: true, // one-time code
      handle: async ({ req }) => {
        coba = coba.filter((t) => t > now() - 60_000);
        if (coba.length >= 20) throw new ApiError(429, 'BUSY', 'Terlalu banyak percobaan. Tunggu 1 menit.');
        coba.push(now());
        const body = await readJsonBody(req);
        const k = typeof body.kode === 'string' ? body.kode.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
        const v = kode.get(k);
        if (!v || v.sampai < now() || !diizinkan(v.email)) throw new ApiError(401, 'UNAUTHORIZED', 'Kode salah atau sudah lewat 10 menit. Buat kode baru di Motion Studio.');
        kode.delete(k);
        const token = randomBytes(32).toString('hex');
        const p: Perangkat = { id: `pr_${randomBytes(8).toString('hex')}`, nama: namaBersih(body.nama), email: v.email, hash: sha(token), dibuat: now() };
        perangkat = [...perangkat, p];
        await simpan();
        terakhir.set(p.id, now());
        return { token, nama: p.nama };
      },
    },
    {
      method: 'POST',
      path: '/api/render-lokal/agen/ambil',
      public: true,
      handle: async (c) => {
        const p = agen(c);
        let t = ambil(p);
        if (!t) {
          await new Promise<void>((resolve) => {
            const selesai = () => {
              if (!t) t = ambil(p);
              if (t) tutup();
            };
            const tutup = () => {
              clearTimeout(jam);
              penunggu.delete(selesai);
              c.res.off('close', tutup);
              resolve();
            };
            const jam = setTimeout(tutup, pollMs);
            penunggu.add(selesai);
            c.res.on('close', tutup);
          });
          // Re-check at hand-over: another device may have taken it, or this one was removed meanwhile.
          t = c.res.destroyed || !perangkat.includes(p) ? null : ambil(p);
        }
        if (!t) return { tugas: null };
        terakhir.set(p.id, now());
        t.perangkat = p.id;
        t.hidup = now();
        return { tugas: { id: t.id, nama: t.nama, args: t.args, total_ms: t.total_ms, berkas: t.berkas.map(({ nama, size, kunci }) => ({ nama, size, ...(kunci ? { kunci } : {}) })) } };
      },
    },
    {
      method: 'GET',
      path: '/api/render-lokal/agen/tugas/:tugas_id/berkas/:nomor',
      public: true,
      handle: async (c) => {
        const t = pegang(c);
        const b = /^\d{1,4}$/.test(c.params.nomor!) ? t.berkas[Number(c.params.nomor)] : undefined;
        if (!b) throw new ApiError(404, 'NOT_FOUND', 'Berkas tidak ada');
        await sendBytes(c.req, c.res, { size: b.size, mime: 'application/octet-stream', open: async (r) => createReadStream(b.abs, r ?? {}) });
        return undefined;
      },
    },
    {
      method: 'POST',
      path: '/api/render-lokal/agen/tugas/:tugas_id/kemajuan',
      public: true,
      handle: async (c) => {
        const t = pegang(c);
        const body = await readJsonBody(c.req);
        if (typeof body.ms === 'number' && Number.isFinite(body.ms) && body.ms >= 0) t.onTime(Math.min(body.ms, t.total_ms));
        return { ok: true };
      },
    },
    {
      method: 'POST',
      path: '/api/render-lokal/agen/tugas/:tugas_id/gagal',
      public: true,
      handle: async (c) => {
        const t = pegang(c);
        const body = await readJsonBody(c.req);
        t.pindah(`gagal di komputer pengguna: ${String(body.pesan ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);
        return { ok: true };
      },
    },
    {
      method: 'PUT',
      path: '/api/render-lokal/agen/tugas/:tugas_id/hasil',
      public: true,
      handle: async (c) => {
        const t = pegang(c);
        const len = Number(c.req.headers['content-length'] ?? NaN);
        if (!Number.isSafeInteger(len) || len <= 0) throw new ApiError(411, 'LENGTH_REQUIRED', 'Ukuran hasil wajib dikirim');
        if (len > HASIL_MAKS) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Hasil render terlalu besar');
        const mau = c.req.headers['x-sha256'];
        if (typeof mau !== 'string' || !/^[0-9a-f]{64}$/.test(mau)) throw new ApiError(400, 'BAD_REQUEST', 'Sidik hasil wajib dikirim');
        if (t.menerima) throw new ApiError(409, 'BUSY', 'Hasil sedang diterima');
        t.menerima = true;
        const part = path.join(t.dir, 'hasil.part');
        const h = createHash('sha256');
        let n = 0;
        try {
          await pipeline(
            c.req,
            new Transform({
              transform(chunk: Buffer, _e, cb) {
                n += chunk.length;
                h.update(chunk);
                cb(n > len ? new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Hasil render terlalu besar') : null, chunk);
              },
            }),
            createWriteStream(part),
          );
          if (n !== len || h.digest('hex') !== mau) throw new ApiError(400, 'BAD_REQUEST', 'Hasil render rusak di jalan; kirim ulang');
          // Cancelled or moved to the server while the bytes came in: that decision stands.
          if (tugas.get(t.id) !== t) throw new ApiError(404, 'NOT_FOUND', 'Tugas render ini sudah tidak ada');
          await fsp.rename(part, path.join(t.dir, 'out.mp4'));
        } catch (e) {
          t.menerima = false;
          t.hidup = now();
          terakhir.set(t.perangkat!, now());
          await fsp.rm(part, { force: true }).catch(() => undefined);
          throw e;
        }
        t.selesai();
        return { ok: true };
      },
    },
  ];
  return { routes, encode, siap };
}
export type RenderLokal = Awaited<ReturnType<typeof createRenderLokal>>;
