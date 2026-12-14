import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Route } from '../app.js';
import { MEDIA_AREAS, type Workspace, runFfmpeg } from '../core.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import { sendBytes } from '../stream.js';
import { probeFile } from '../../../../packages/core/dist/storage/probe.js';
import { loadRegistryRO } from '../../../../packages/core/dist/storage/registry.js';
import type { Mt2Deps, Mt2Musik, Mt2PilihanMusik, Mt2Tugas } from './kontrak.js';
import { MUSIK_BAWAAN, bacaInti, bacaMusik, catatKeputusan, dirProyek, fileProyek, kirimBerkas, musikPath, ubahJson } from './simpan.js';
import { bacaRef, denganBerkasMedia, muatInti, olehDari, periksaMedia, susunProyekView } from './tampilan.js';

/**
 * Motion Transfer v2 step 4b — Musik (team produk-variasi-adegan; PRD §4.5, DESAIN-TEKNIS §4.5).
 * Default = audio of the reference video: FFmpeg (core runFfmpeg, below-normal priority) on the
 * 'lokal' antrean lane → simpan.ts musikPath (AAC .m4a). Other choices: upload / Brand Kit asset
 * (ref) / tanpa. Writes ONLY musik.json + musik.m4a.
 */

const PILIHAN: readonly Mt2PilihanMusik[] = ['contoh', 'upload', 'pustaka', 'tanpa'];
const sasaranMusik = (pid: string) => `musik/${pid}`;
const MIME_AUDIO: Record<string, string> = { '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.mov': 'video/quicktime' };

const detik = (ms: number) => Math.round(ms / 100) / 10;
const adaFile = (f: string) => fsp.stat(f).then((s) => s.isFile(), () => false);

const ubahMusik = (ws: Workspace, pid: string, fn: (m: Mt2Musik) => void, now: number) =>
  ubahJson<Mt2Musik>(fileProyek(ws, pid, 'musik'), MUSIK_BAWAAN, (m) => {
    fn(m);
    m.diubah_at = now;
  });

export const musikRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/proyek/:project_id/musik';
  return [
    {
      method: 'POST',
      path: b,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const inti = await muatInti(ws, pid);
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ['pilihan', 'ref']);
        const pilihan = body.pilihan as Mt2PilihanMusik;
        if (!PILIHAN.includes(pilihan)) throw new ApiError(400, 'BAD_REQUEST', 'Pilihan musik: contoh, upload, pustaka, atau tanpa');
        const lama = await bacaMusik(ws, pid);
        const now = deps.now();

        if (pilihan === 'contoh') {
          const sudahAda = lama.pilihan === 'contoh' && lama.status === 'siap' && (await adaFile(musikPath(ws, pid)));
          if (!sudahAda) await ubahMusik(ws, pid, (m) => Object.assign(m, { pilihan: 'contoh', status: 'kosong', durasi: null, ref: null, alasan: null }), now);
          await mulaiAmbilMusik(ws, deps, pid);
        } else if (pilihan === 'tanpa') {
          await ubahMusik(ws, pid, (m) => Object.assign(m, { pilihan: 'tanpa', status: 'siap', durasi: null, ref: null, alasan: null }), now);
        } else {
          const ref = bacaRef(body.ref);
          if (!ref) throw new ApiError(400, 'BAD_REQUEST', 'Pilih file musiknya dulu');
          const v = await periksaMedia(ws, ref);
          if (v.probe && !v.probe.audio_codec) throw new ApiError(422, 'EDIT_INVALID', 'File ini tidak punya suara');
          const durasi = v.probe ? detik(v.probe.duration_ms) : null;
          await ubahMusik(ws, pid, (m) => Object.assign(m, { pilihan, status: 'siap', durasi, ref, alasan: null }), now);
        }
        if (lama.pilihan !== pilihan) await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: inti.brand_id, apa: 'musik.pilih', sasaran: 'musik', dari: lama.pilihan, jadi: pilihan, skor: null });
        return { proyek: await susunProyekView(ws, pid, deps.antrean) };
      },
    },
    {
      method: 'POST',
      path: `${b}/ambil`,
      handle: async ({ params, req }) => {
        const pid = params.project_id!;
        const inti = await muatInti(ws, pid);
        await readJsonBody(req);
        if (!inti.referensi) throw new ApiError(422, 'PRECONDITION', 'Video contoh belum siap, jadi musiknya belum bisa diambil');
        if (!deps.antrean.sedangDibuat(sasaranMusik(pid))) await ubahMusik(ws, pid, (m) => Object.assign(m, { pilihan: 'contoh', status: 'kosong', durasi: null, ref: null, alasan: null }), deps.now());
        const tugas = await mulaiAmbilMusik(ws, deps, pid);
        const jalan: Mt2Tugas[] = tugas ? [tugas] : deps.antrean.daftar({ project_id: pid, jenis: 'musik' }).filter((t) => t.state === 'antre' || t.state === 'jalan');
        return { proyek: await susunProyekView(ws, pid, deps.antrean), tugas: jalan };
      },
    },
    {
      method: 'GET',
      path: `${b}/dengar`,
      handle: async ({ params, req, res }) => {
        const pid = params.project_id!;
        await muatInti(ws, pid);
        const m = await bacaMusik(ws, pid);
        if (m.pilihan === 'contoh') return kirimBerkas(req, res, musikPath(ws, pid), 'audio/mp4');
        if (m.pilihan !== 'tanpa' && m.ref) {
          const v = await periksaMedia(ws, m.ref);
          const rel = await ws.blobs.resolve(v.rel_path, MEDIA_AREAS);
          const st = await ws.blobs.stat(rel);
          if (!st?.isFile) throw new ApiError(404, 'NOT_FOUND', 'File musik tidak ditemukan');
          await sendBytes(req, res, { size: st.size, mime: MIME_AUDIO[path.extname(rel).toLowerCase()] ?? 'application/octet-stream', open: (range) => ws.blobs.readStream(rel, range) });
          return undefined;
        }
        throw new ApiError(404, 'NOT_FOUND', 'Tidak ada musik untuk didengar');
      },
    },
  ];
};

/**
 * Queue the extraction of the reference video's audio (called by proyek.ts after a transfer job is
 * linked). Returns the task, or null when nothing to do (not 'contoh', no reference yet, already
 * extracted, or already running).
 */
export async function mulaiAmbilMusik(ws: Workspace, deps: Mt2Deps, projectId: string): Promise<Mt2Tugas | null> {
  const inti = await bacaInti(ws, projectId);
  if (!inti?.referensi) return null;
  const ref = inti.referensi;
  const m = await bacaMusik(ws, projectId);
  if (m.pilihan !== 'contoh') return null;
  const sasaran = sasaranMusik(projectId);
  if (deps.antrean.sedangDibuat(sasaran)) return null;
  if (m.status === 'siap' && (await adaFile(musikPath(ws, projectId)))) return null;
  await ubahMusik(ws, projectId, (x) => Object.assign(x, { status: 'mengambil', alasan: null }), deps.now());

  return deps.antrean.tambah({
    jenis: 'musik',
    jalur: 'lokal',
    project_id: projectId,
    brand_id: inti.brand_id,
    label: 'Musik dari video contoh',
    sasaran,
    jalan: async (signal) => {
      const gagal = async (alasan: string): Promise<never> => {
        await ubahMusik(ws, projectId, (x) => Object.assign(x, { status: 'gagal', alasan }), deps.now());
        throw new ApiError(422, 'PRECONDITION', alasan);
      };
      const dir = dirProyek(ws, projectId);
      const akhir = musikPath(ws, projectId);
      const sementara = path.join(dir, 'musik.part.m4a');
      try {
        const v = (await loadRegistryRO(ws)).versions[ref.version_id];
        if (v?.probe && !v.probe.audio_codec) return await gagal('Video contoh tidak punya suara, jadi tidak ada musik yang bisa diambil. Pilih musik lain.');
        await fsp.mkdir(dir, { recursive: true });
        await fsp.rm(sementara, { force: true });
        await denganBerkasMedia(ws, ref, (src) =>
          runFfmpeg(['-hide_banner', '-nostdin', '-y', '-v', 'error', '-i', src, '-vn', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k', '-progress', 'pipe:1', sementara], { cwd: dir, signal }),
        );
        if (signal.aborted) throw new Error('batal');
        await fsp.rename(sementara, akhir);
        const info = await probeFile(akhir);
        const durasi = info ? detik(info.duration_ms) : null;
        await ubahMusik(ws, projectId, (x) => Object.assign(x, { status: 'siap', durasi, alasan: null }), deps.now());
      } catch (e) {
        await fsp.rm(sementara, { force: true }).catch(() => undefined);
        if (signal.aborted) {
          await ubahMusik(ws, projectId, (x) => Object.assign(x, { status: 'kosong', alasan: null }), deps.now());
          throw e;
        }
        if (e instanceof ApiError && (await bacaMusik(ws, projectId)).status === 'gagal') throw e;
        deps.onError?.(e);
        return await gagal('Gagal mengambil musik dari video contoh. Coba ambil lagi atau pilih musik lain.');
      }
    },
  });
}

/**
 * An extraction left 'mengambil' after a server restart (no task runs for it) becomes 'gagal': the
 * team sees why and can press "ambil lagi". Called by proyek.ts when the project is read.
 */
export async function perbaikiMusikTerhenti(ws: Workspace, deps: Mt2Deps, projectId: string): Promise<void> {
  const m = await bacaMusik(ws, projectId);
  if (m.status !== 'mengambil' || deps.antrean.sedangDibuat(sasaranMusik(projectId))) return;
  await ubahMusik(
    ws,
    projectId,
    (x) => {
      if (x.status === 'mengambil') Object.assign(x, { status: 'gagal', alasan: 'Terhenti karena server mulai ulang. Tekan ambil lagi.' });
    },
    deps.now(),
  );
}
