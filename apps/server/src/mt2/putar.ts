import { createReadStream, promises as fsp } from 'node:fs';
import { spawn } from 'node:child_process';
import type { Route } from '../app.js';
import type { Workspace } from '../core.js';
import { ApiError } from '../errors.js';
import { createStreamSigner, sendBytes } from '../stream.js';
import { ffmpegBin } from '../../../../packages/core/dist/storage/ffmpeg.js';
import { lowerPriority } from '../../../../packages/core/dist/storage/priority.js';
import { bacaHasil, hasilPath, klipPath, salinanSementara } from './simpan.js';
import { wajibInti } from './gerak.js';

/**
 * Playing clips (step 7) and finished videos (step 8) in the browser (22 Des: five clips of ~7 MB each were
 * downloaded whole before the first one could start, almost a minute through the office PC → VPS line).
 *
 * `…/putar` (signed-in) returns a short signed link; `<video src>` then streams it with Range, so it starts
 * at once. The link serves a light copy (540p, made once, low priority, one at a time, kept in the temp
 * folder); when that copy cannot be made or is not smaller, the original. Joining, scoring and downloading
 * always use the original file.
 */
export const PUTAR_TTL_MS = 2 * 60 * 60_000;
const RINGAN_MIN_BYTES = 1_500_000;

let antre: Promise<unknown> = Promise.resolve();

/** Light copy of a video, or null = play the original. */
export async function videoRingan(file: string, st: { size: number; mtimeMs: number }, buat: (masuk: string, keluar: string) => Promise<boolean> = buatRinganFfmpeg, dir?: string): Promise<string | null> {
  if (st.size < RINGAN_MIN_BYTES) return null;
  const satuSatu = (masuk: string, keluar: string): Promise<boolean> => {
    const kerja = antre.then(() => buat(masuk, keluar));
    antre = kerja.catch(() => undefined);
    return kerja;
  };
  const hasil = await salinanSementara(file, st, 'mp4', satuSatu, dir);
  const s = hasil ? await fsp.stat(hasil).catch(() => null) : null;
  return hasil && s?.isFile() && s.size < st.size ? hasil : null;
}

function buatRinganFfmpeg(masuk: string, keluar: string): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(
        ffmpegBin(),
        ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', masuk, '-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale='min(540,iw)':-2,format=yuv420p", '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '2', '-b:v', '1000k', '-maxrate', '1250k', '-bufsize', '2000k', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-f', 'mp4', keluar],
        { windowsHide: true, stdio: 'ignore' },
      );
    } catch {
      return resolve(false);
    }
    lowerPriority(child);
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    const fin = (v: boolean) => {
      clearTimeout(timer);
      resolve(v);
    };
    child.on('error', () => fin(false));
    child.on('close', (code) => fin(code === 0));
  });
}

export const putarRoutes = (ws: Workspace, deps: { now: () => number }): Route[] => {
  const signer = createStreamSigner(deps.now);
  /** kunci '' = the finished video of the variation. The path helpers validate every id. */
  const fileDari = (pid: string, vid: string, kunci: string) => (kunci ? klipPath(ws, pid, vid, kunci) : hasilPath(ws, pid, vid));
  const subjek = (pid: string, vid: string, kunci: string) => `mt2:${pid}:${vid}:${kunci}`;
  const tautan = async (pid: string, vid: string, kunci: string) => {
    const file = fileDari(pid, vid, kunci);
    const st = await fsp.stat(file).catch(() => null);
    if (!st?.isFile()) throw new ApiError(404, 'NOT_FOUND', 'Video ini belum ada');
    await videoRingan(file, st).catch(() => null);
    const t = signer.signSubjek(subjek(pid, vid, kunci), PUTAR_TTL_MS);
    const q = new URLSearchParams({ p: pid, v: vid, ...(kunci ? { k: kunci } : {}), exp: String(t.exp), sig: t.sig });
    return { url: `/api/mt2/putar?${q.toString()}`, expires_at: t.exp };
  };
  return [
    {
      method: 'GET',
      path: '/api/mt2/proyek/:project_id/gerak/:variasi_id/:kunci/putar',
      handle: async ({ params }) => {
        await wajibInti(ws, params.project_id!);
        return tautan(params.project_id!, params.variasi_id!, params.kunci!);
      },
    },
    {
      method: 'GET',
      path: '/api/mt2/proyek/:project_id/hasil/:variasi_id/putar',
      handle: async ({ params }) => {
        const pid = params.project_id!;
        await wajibInti(ws, pid);
        const h = (await bacaHasil(ws, pid)).find((x) => x.variasi_id === params.variasi_id);
        if (h?.status !== 'siap') throw new ApiError(404, 'NOT_FOUND', 'Hasil video ini belum siap');
        return tautan(pid, params.variasi_id!, '');
      },
    },
    {
      method: 'GET',
      path: '/api/mt2/putar',
      public: true, // <video> cannot send Authorization; the HMAC signature is the credential
      handle: async ({ req, res, url }) => {
        const pid = url.searchParams.get('p') ?? '';
        const vid = url.searchParams.get('v') ?? '';
        const kunci = url.searchParams.get('k') ?? '';
        signer.verifySubjek(subjek(pid, vid, kunci), url.searchParams.get('exp'), url.searchParams.get('sig'));
        const asli = fileDari(pid, vid, kunci);
        const st = await fsp.stat(asli).catch(() => null);
        if (!st?.isFile()) throw new ApiError(404, 'NOT_FOUND', 'Video ini belum ada');
        const ringan = await videoRingan(asli, st).catch(() => null);
        const file = ringan ?? asli;
        const size = ringan ? (await fsp.stat(ringan)).size : st.size;
        await sendBytes(req, res, { size, mime: 'video/mp4', open: async (r) => createReadStream(file, r ? { start: r.start, end: r.end } : {}) });
        return undefined;
      },
    },
  ];
};
