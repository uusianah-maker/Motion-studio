import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createReadStream } from 'node:fs';
import type { Route } from '../app.js';
import { RENDER_SHORT_SIDES, StorageService, type Workspace, runFfmpeg } from '../core.js';
import { ApiError } from '../errors.js';
import { sendBytes } from '../stream.js';
import { probeFile } from '../../../../packages/core/dist/storage/probe.js';
import { bodyJson, pilihanDariBody, sedangJalan, urutItem, wajibInti } from './gerak.js';
import { type Mt2Deps, type Mt2GambarAdegan, type Mt2Hasil, type Mt2Musik, type Mt2Ref, Mt2MesinError, potonganUsang } from './kontrak.js';
import { denganBerkasMedia, folderKerja } from './lokal/qc.js';
import { siapkanZip } from './lokal/zip.js';
import {
  bacaAdegan,
  bacaHasil,
  bacaInti,
  bacaMusik,
  bacaPotongan,
  bacaQc,
  bacaVariasi,
  fileProyek,
  hasilPath,
  klipPath,
  musikPath,
  sasaranItem,
  ubahJson,
} from './simpan.js';
import { susunProyekView } from './tampilan.js';

/**
 * Motion Transfer v2 step 8 — Gabung & Unduh (team gerak-qc-gabung; PRD §5, DESAIN-TEKNIS §4.10).
 * Per active variation: approved clips in scene order → scale/crop 1080x1920 30fps, concat, music
 * (musik.m4a or the chosen ref; 'tanpa' = silent) trimmed to the length, H.264 + AAC MP4 → simpan.ts
 * hasilPath + imported into the project media (opens in the Editor). FFmpeg on the 'lokal' lane.
 * Download one, or every ready result as one ZIP (stored, no compression). Writes ONLY hasil.json + hasil/.
 */

const FPS = 30;
const FADE = 1;

const hasilBaru = (variasi_id: string): Mt2Hasil => ({ variasi_id, status: 'belum', durasi: null, skor_rata: null, ref: null, nama_file: null, alasan: null, dibuat_at: null });

function ubahHasil(ws: Workspace, projectId: string, variasiId: string, ubah: (h: Mt2Hasil) => void): Promise<Mt2Hasil[]> {
  return ubahJson<Mt2Hasil[]>(fileProyek(ws, projectId, 'hasil'), [], (daftar) => {
    let h = daftar.find((x) => x.variasi_id === variasiId);
    if (!h) {
      h = hasilBaru(variasiId);
      daftar.push(h);
    }
    ubah(h);
    daftar.sort((a, b) => Number(a.variasi_id.slice(1)) - Number(b.variasi_id.slice(1)));
  });
}

/**
 * A join that did not finish (cancelled / failed / server restarted) goes back to what it was: an older
 * result that was already made (file still on disk) stays 'siap' and downloadable. Only a first-time
 * result becomes 'gagal' (cancel: back to 'belum').
 */
export async function kembaliSemulaHasil(ws: Workspace, projectId: string, h: Mt2Hasil, hasil: 'batal' | 'gagal', alasan: string): Promise<void> {
  const lama = !!h.ref && h.dibuat_at !== null && (await fsp.stat(hasilPath(ws, projectId, h.variasi_id)).then((s) => s.isFile(), () => false));
  if (lama) {
    h.status = 'siap';
    h.alasan = hasil === 'batal' ? null : `Gabung ulang gagal, hasil lama masih dipakai. ${alasan}`.slice(0, 300);
  } else if (hasil === 'batal') {
    // Batalkan oleh tim bukan kegagalan: kembali seperti semula (belum digabung), tanpa pesan gagal.
    h.status = 'belum';
    h.alasan = null;
  } else {
    h.status = 'gagal';
    h.alasan = alasan;
  }
}

/** Results left 'menggabung' after a restart (the queue is in memory) become 'gagal'. */
export async function tandaiGabungTerhenti(ws: Workspace, deps: Mt2Deps, projectId: string): Promise<void> {
  const file = fileProyek(ws, projectId, 'hasil');
  if (!(await fsp.stat(file).then(() => true, () => false))) return;
  await ubahJson<Mt2Hasil[]>(file, [], async (daftar) => {
    for (const h of daftar) {
      if (h.status === 'menggabung' && !sedangJalan(deps, projectId, 'gabung', h.variasi_id)) await kembaliSemulaHasil(ws, projectId, h, 'gagal', h.ref && h.dibuat_at !== null ? 'Terhenti karena server mulai ulang.' : 'Terhenti karena server mulai ulang. Gabungkan lagi.');
    }
  });
}
async function tandaiGabungSemua(ws: Workspace, deps: Mt2Deps): Promise<void> {
  try {
    const root = path.dirname(path.dirname(path.dirname(fileProyek(ws, 'x', 'hasil'))));
    for (const id of await fsp.readdir(root).catch(() => [] as string[])) {
      if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) await tandaiGabungTerhenti(ws, deps, id).catch(() => undefined);
    }
  } catch (e) {
    deps.onError?.(e);
  }
}

// ------------------------------------------------------------------ plan

interface Klip {
  kunci: string;
  file: string;
  durasi: number | null;
  skor: number | null;
  versi: number;
}
type Rencana = { ok: true; variasi_id: string; klip: Klip[]; musik: Mt2Musik } | { ok: false; variasi_id: string; alasan: string };

const namaAdegan = (kunci: string) => kunci.slice(1).replace(/-/g, '+');

const sortAdegan = (a: Mt2GambarAdegan, b: Mt2GambarAdegan) => urutItem({ variasi_id: a.variasi_id, kunci: a.kunci }, { variasi_id: b.variasi_id, kunci: b.kunci });

/** Which clips (approved only, scene order) make up each variation, or why one is refused. */
async function susunRencana(ws: Workspace, projectId: string, variasiIds: string[], musik: Mt2Musik): Promise<Rencana[]> {
  const [adegan, pot, qc] = await Promise.all([bacaAdegan(ws, projectId), bacaPotongan(ws, projectId), bacaQc(ws, projectId)]);
  const out: Rencana[] = [];
  for (const v of variasiIds) {
    const scenes = adegan.filter((a) => a.variasi_id === v).sort(sortAdegan);
    if (!scenes.length) {
      out.push({ ok: false, variasi_id: v, alasan: 'Variasi ini belum punya adegan. Buat gambar adegan dulu.' });
      continue;
    }
    const klip: Klip[] = [];
    const kurang: string[] = [];
    const lama: string[] = [];
    for (const a of scenes) {
      const p = pot.find((x) => x.variasi_id === v && x.kunci === a.kunci);
      const q = qc[sasaranItem(v, a.kunci)];
      const disetujui = !!p && p.status === 'siap' && !!q && q.versi === p.versi && q.keputusan === 'setuju';
      const file = klipPath(ws, projectId, v, a.kunci);
      if (disetujui && potonganUsang(p!, a)) {
        // The clip was made from a scene picture that was redone afterwards: it still moves the OLD picture.
        lama.push(namaAdegan(a.kunci));
        continue;
      }
      if (!disetujui || !(await fsp.stat(file).then((s) => s.isFile(), () => false))) kurang.push(namaAdegan(a.kunci));
      else klip.push({ kunci: a.kunci, file, durasi: p!.durasi, skor: q!.qc?.total ?? null, versi: p!.versi });
    }
    if (kurang.length || lama.length) {
      const bagian: string[] = [];
      if (kurang.length) bagian.push(`Adegan ${kurang.join(', ')} belum punya potongan yang disetujui di Cek mutu`);
      if (lama.length) bagian.push(`Adegan ${lama.join(', ')} dibuat dari gambar adegan yang sudah diganti. Gerakkan ulang di langkah 4 (kalau gambar barunya belum disetujui, setujui dulu di langkah 3), lalu setujui lagi di Cek mutu`);
      out.push({ ok: false, variasi_id: v, alasan: bagian.join('. ') });
      continue;
    }
    if (musik.pilihan === 'contoh' && !(await fsp.stat(musikPath(ws, projectId)).then((s) => s.isFile(), () => false))) {
      out.push({ ok: false, variasi_id: v, alasan: 'Musik dari video contoh belum siap. Tunggu pengambilan musik selesai atau pilih "Tanpa musik".' });
      continue;
    }
    if ((musik.pilihan === 'upload' || musik.pilihan === 'pustaka') && !musik.ref) {
      out.push({ ok: false, variasi_id: v, alasan: 'Musik pilihan belum dipilih filenya. Pilih musik atau "Tanpa musik".' });
      continue;
    }
    out.push({ ok: true, variasi_id: v, klip, musik });
  }
  return out;
}

// ------------------------------------------------------------------ FFmpeg

/**
 * Length of the joined video: the owner's chosen length, else the reference video's. The providers
 * return clips of their own fixed lengths, so the joined result is fitted to this (null = no target).
 */
export const panjangTarget = (inti: { durasi_target: number | null; durasi_contoh: number | null }): number | null => {
  const t = inti.durasi_target ?? inti.durasi_contoh;
  return t && t > 0 ? t : null;
};
/** Slow down / speed up clips only a little (±25%); what is still missing is a held last frame, what is too much is cut. */
export const skalaKlip = (jumlahKlip: number, target: number | null): number => (target && jumlahKlip > 0 ? Math.min(1.25, Math.max(0.8, target / jumlahKlip)) : 1);

/** ffmpeg arguments: every clip scaled / cropped to 9:16 (default 1080x1920) 30 fps, joined; the music (or silence) cut to the length. */
export function argsGabung(o: { klip: string[]; musik: string | null; panjang: number; keluar: string; skala?: number; ukuran?: number }): string[] {
  const LEBAR = o.ukuran ?? 1080;
  const TINGGI = Math.round((LEBAR * 16) / 9 / 2) * 2;
  const n = o.klip.length;
  const L = o.panjang.toFixed(3);
  const args = ['-hide_banner', '-nostdin', '-v', 'error', '-y'];
  for (const f of o.klip) args.push('-i', f);
  if (o.musik) args.push('-i', o.musik);
  else args.push('-f', 'lavfi', '-t', L, '-i', 'anullsrc=r=44100:cl=stereo');
  const bagian = o.klip.map((_, i) => `[${i}:v]scale=${LEBAR}:${TINGGI}:force_original_aspect_ratio=increase,crop=${LEBAR}:${TINGGI},setsar=1,fps=${FPS}${o.skala && o.skala !== 1 ? `,setpts=PTS*${o.skala.toFixed(4)}` : ''},format=yuv420p[v${i}]`);
  // tpad holds the last frame when the clips are still shorter than the target; -t cuts anything longer.
  const gabung = `${o.klip.map((_, i) => `[v${i}]`).join('')}concat=n=${n}:v=1:a=0,tpad=stop_mode=clone:stop_duration=${L}[v]`;
  const fade = Math.max(0, o.panjang - FADE);
  const suara = o.musik ? `[${n}:a]aresample=44100,atrim=0:${L},asetpts=PTS-STARTPTS,afade=t=out:st=${fade.toFixed(3)}:d=${FADE},apad=whole_dur=${L}[a]` : `[${n}:a]anull[a]`;
  args.push('-filter_complex', [...bagian, gabung, suara].join(';'), '-map', '[v]', '-map', '[a]');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-threads', '2', '-r', String(FPS), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-t', L, '-movflags', '+faststart', '-map_metadata', '-1', o.keluar);
  return args;
}

const namaBerkas = (variasiId: string) => `Motion Transfer ${variasiId.toUpperCase()}.mp4`;
const namaAman = (nama: string) => nama.replace(/[^A-Za-z0-9._ -]/g, '_');
const headerUnduh = (nama: string) => `attachment; filename="${namaAman(nama)}"; filename*=UTF-8''${encodeURIComponent(nama)}`;

async function gabungkan(ws: Workspace, deps: Mt2Deps, projectId: string, r: Extract<Rencana, { ok: true }>, ukuran: number, signal: AbortSignal): Promise<void> {
  const kerja = await folderKerja(deps.tmpDir);
  try {
    await ubahHasil(ws, projectId, r.variasi_id, (h) => {
      h.status = 'menggabung';
      h.alasan = null;
    });
    let jumlah = 0;
    for (const k of r.klip) {
      const p = await probeFile(k.file);
      if (!p) throw new ApiError(422, 'PRECONDITION', `Potongan adegan ${namaAdegan(k.kunci)} tidak bisa dibaca`);
      jumlah += p.duration_ms / 1000;
    }
    // The result follows the reference video (or the length the owner chose), not whatever the engine returned.
    const inti = await bacaInti(ws, projectId);
    const target = inti ? panjangTarget(inti) : null;
    const skala = skalaKlip(jumlah, target);
    const panjang = target ?? jumlah;
    const keluar = path.join(kerja.dir, 'hasil.mp4');
    const jalankan = (musik: string | null) => runFfmpeg(argsGabung({ klip: r.klip.map((k) => k.file), musik, panjang, keluar, skala, ukuran }), { cwd: kerja.dir, signal });
    if (r.musik.pilihan === 'tanpa') await jalankan(null);
    else if (r.musik.pilihan === 'contoh') await jalankan(musikPath(ws, projectId));
    else await denganBerkasMedia(ws, r.musik.ref as Mt2Ref, (abs) => jalankan(abs));
    if (signal.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');

    const probe = await probeFile(keluar);
    if (!probe) throw new ApiError(422, 'PRECONDITION', 'Hasil gabungan tidak bisa dibaca');
    const nama = namaBerkas(r.variasi_id);
    const svc = new StorageService(ws);
    const lama = (await bacaHasil(ws, projectId)).find((h) => h.variasi_id === r.variasi_id)?.ref ?? null;
    let ref: Mt2Ref;
    try {
      if (!lama) throw new Error('baru');
      const x = await svc.addVersion({ media_id: lama.media_id, sourcePath: keluar, makeCurrent: true, actor: 'user' });
      ref = { media_id: x.result.media.media_id, version_id: x.result.version.version_id };
    } catch {
      const x = await svc.importMedia({ sourcePath: keluar, scope: { kind: 'project', project_id: projectId }, display_name: nama, actor: 'user' });
      ref = { media_id: x.media.media_id, version_id: x.version.version_id };
    }
    // The Editor must not stream the full-size file (2K = 22 MB for 14 s): its light copy is made before the
    // result shows as ready, waiting at most a minute (the queue is shared; it goes on in the background).
    if (deps.salinanRingan) {
      let jam: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([deps.salinanRingan(ref.version_id).catch((e) => deps.onError?.(e)), new Promise<void>((ok) => (jam = setTimeout(ok, 60_000)))]);
      clearTimeout(jam);
    }
    const tujuan = hasilPath(ws, projectId, r.variasi_id);
    await fsp.mkdir(path.dirname(tujuan), { recursive: true });
    await fsp.copyFile(keluar, `${tujuan}.tmp`);
    await fsp.rename(`${tujuan}.tmp`, tujuan);
    const skor = r.klip.map((k) => k.skor).filter((x): x is number => x !== null);
    await ubahHasil(ws, projectId, r.variasi_id, (h) => {
      h.status = 'siap';
      h.durasi = Math.round(probe.duration_ms / 10) / 100;
      h.skor_rata = skor.length ? Math.round(skor.reduce((a, b) => a + b, 0) / skor.length) : null;
      h.ref = ref;
      h.nama_file = nama;
      h.alasan = null;
      h.dibuat_at = deps.now();
      h.ukuran = ukuran;
      h.klip_versi = Object.fromEntries(r.klip.map((k) => [k.kunci, k.versi]));
    });
  } catch (e) {
    const batal = signal.aborted || (e instanceof Mt2MesinError && e.kind === 'batal');
    const aman = e instanceof ApiError || e instanceof Mt2MesinError ? e.message.slice(0, 300) : 'Penggabungan gagal (FFmpeg atau kesalahan di server)';
    await ubahJson<Mt2Hasil[]>(fileProyek(ws, projectId, 'hasil'), [], async (daftar) => {
      const h = daftar.find((x) => x.variasi_id === r.variasi_id);
      if (h) await kembaliSemulaHasil(ws, projectId, h, batal ? 'batal' : 'gagal', aman);
    }).catch(() => undefined);
    if (batal) return;
    throw e;
  } finally {
    await kerja.selesai();
  }
}

/** Queue the join of one variation (already checked by susunRencana). */
async function antreGabung(ws: Workspace, deps: Mt2Deps, projectId: string, brandId: string, r: Extract<Rencana, { ok: true }>, ukuran: number) {
  await ubahHasil(ws, projectId, r.variasi_id, (h) => {
    h.status = 'menggabung';
    h.alasan = null;
  });
  return deps.antrean.tambah({
    jenis: 'gabung',
    jalur: 'lokal',
    project_id: projectId,
    brand_id: brandId,
    label: `${r.variasi_id.toUpperCase()} · gabung video`,
    sasaran: r.variasi_id,
    jalan: (signal) => gabungkan(ws, deps, projectId, r, ukuran, signal),
  });
}

/** Join one variation by itself once all its clips are ready (gerak.ts); not complete yet = nothing happens. */
export async function gabungOtomatis(ws: Workspace, deps: Mt2Deps, projectId: string, variasiId: string): Promise<void> {
  const inti = await wajibInti(ws, projectId);
  const [r] = await susunRencana(ws, projectId, [variasiId], await bacaMusik(ws, projectId));
  if (!r?.ok || sedangJalan(deps, projectId, 'gabung', variasiId)) return;
  const dulu = (await bacaHasil(ws, projectId)).find((h) => h.variasi_id === variasiId);
  await antreGabung(ws, deps, projectId, inti.brand_id, r, dulu?.ukuran ?? 1080);
}

// ------------------------------------------------------------------ routes

export const gabungRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  void tandaiGabungSemua(ws, deps);
  const tampil = (projectId: string) => susunProyekView(ws, projectId, deps.antrean);

  return [
    {
      method: 'POST',
      path: '/api/mt2/proyek/:project_id/gabung',
      handle: async ({ req, params }) => {
        const projectId = params.project_id!;
        const inti = await wajibInti(ws, projectId);
        await tandaiGabungTerhenti(ws, deps, projectId);
        const body = await bodyJson(req);
        const { variasi_ids } = pilihanDariBody(body);
        const ukuran = body.short_side === undefined ? 1080 : Number(body.short_side);
        if (!(RENDER_SHORT_SIDES as readonly number[]).includes(ukuran)) throw new ApiError(400, 'BAD_REQUEST', `Ukuran video wajib salah satu dari ${RENDER_SHORT_SIDES.join(', ')}`);
        const aktif = (await bacaVariasi(ws, projectId)).filter((v) => v.aktif).map((v) => v.variasi_id);
        for (const id of variasi_ids ?? []) if (!aktif.includes(id)) throw new ApiError(400, 'BAD_REQUEST', `Variasi ${id.toUpperCase()} tidak aktif`);
        const dipilih = (variasi_ids ?? aktif).filter((id) => aktif.includes(id));
        if (!dipilih.length) throw new ApiError(409, 'PRECONDITION', 'Belum ada variasi yang aktif');
        const rencana = await susunRencana(ws, projectId, dipilih, await bacaMusik(ws, projectId));
        const ditolak = rencana.filter((r): r is Extract<Rencana, { ok: false }> => !r.ok).map((r) => ({ variasi_id: r.variasi_id, alasan: r.alasan }));
        for (const d of ditolak) {
          // A result that is already ready stays as it is; only a missing one shows why it was refused.
          await ubahHasil(ws, projectId, d.variasi_id, (h) => {
            if (h.status !== 'siap' && h.status !== 'menggabung') {
              h.status = 'gagal';
              h.alasan = d.alasan;
            }
          });
        }
        const tugas = [];
        for (const r of rencana) {
          if (!r.ok || sedangJalan(deps, projectId, 'gabung', r.variasi_id)) continue;
          tugas.push(await antreGabung(ws, deps, projectId, inti.brand_id, r, ukuran));
        }
        if (!tugas.length && ditolak.length) throw new ApiError(409, 'PRECONDITION', ditolak.map((d) => `${d.variasi_id.toUpperCase()}: ${d.alasan}`).join('. '));
        return { proyek: await tampil(projectId), tugas, ditolak };
      },
    },
    {
      method: 'GET',
      path: '/api/mt2/proyek/:project_id/hasil/zip',
      handle: async ({ req: _req, res, params }) => {
        const projectId = params.project_id!;
        await wajibInti(ws, projectId);
        const siap = (await bacaHasil(ws, projectId)).filter((h) => h.status === 'siap');
        const berkas: { nama: string; file: string }[] = [];
        for (const h of siap) {
          const file = hasilPath(ws, projectId, h.variasi_id);
          if (await fsp.stat(file).then((s) => s.isFile(), () => false)) berkas.push({ nama: h.nama_file ?? namaBerkas(h.variasi_id), file });
        }
        if (!berkas.length) throw new ApiError(404, 'NOT_FOUND', 'Belum ada hasil video yang siap diunduh');
        const zip = await siapkanZip(berkas);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Length': zip.ukuran,
          'Content-Disposition': headerUnduh(`Motion Transfer ${projectId}.zip`),
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        await pipeline(zip.alir(), res).catch(() => undefined);
        return undefined;
      },
    },
    {
      method: 'GET',
      path: '/api/mt2/proyek/:project_id/hasil/:variasi_id/unduh',
      handle: async ({ req, res, params }) => {
        const projectId = params.project_id!;
        await wajibInti(ws, projectId);
        const file = hasilPath(ws, projectId, params.variasi_id!);
        const h = (await bacaHasil(ws, projectId)).find((x) => x.variasi_id === params.variasi_id);
        const st = await fsp.stat(file).catch(() => null);
        if (!h || h.status !== 'siap' || !st?.isFile()) throw new ApiError(404, 'NOT_FOUND', 'Hasil video ini belum siap');
        await sendBytes(req, res, {
          size: st.size,
          mime: 'video/mp4',
          open: async (r) => createReadStream(file, r ? { start: r.start, end: r.end } : {}),
          headers: { 'Content-Disposition': headerUnduh(h.nama_file ?? namaBerkas(h.variasi_id)) },
        });
        return undefined;
      },
    },
  ];
};
