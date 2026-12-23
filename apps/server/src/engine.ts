import type { Route } from './app.js';
import type { BebanGate } from './beban.js';
import type { Copilot } from './copilot.js';
import {
  type EngineConfig,
  type EngineMode,
  type EngineStatus,
  type Workspace,
  audit,
  continueRefusedJob,
  editTransfer,
  isBatchName,
  isJobId,
  labelDrafMesin,
  listEngineBatches,
  listProjectIds,
  listEngineJobs,
  joinTtsParts,
  listTtsOptions,
  pendingPlan,
  readTtsResult,
  addSuaraOwner,
  clearSuaraOwnerRemovals,
  readSuaraOwner,
  readSuaraProfilResult,
  removeSuaraOwner,
  readVisualResult,
  readVoIndex,
  type TtsOptions,
  DIBATALKAN_PEMAKAI,
  cekBekuBatchLama,
  readPenolakanBatch,
  loadEnginePlan,
  prepareEngineJob,
  readBatchDecisions,
  readEngineBatchView,
  readEngineLog,
  readEngineStatus,
  scrubPaths,
  readPisahResult,
  readProject,
  readShotExclusions,
  readShotLibrary,
  readShotThumbs,
  readTransferImage,
  readBeatspotView,
  rerunBeatspot,
  readTransferView,
  runEngineJob,
  setShotExclusions,
  settleOrphanJob,
  validateEngineJob,
  DEPAN_FPS,
  depanSource,
} from './core.js';
import { ApiError } from './errors.js';
import { readJsonBody } from './http.js';
// Des 2026 (owner shot tags): not re-exported by the core index yet, so taken from the built module.
import { readShotTags, setShotTags, shotTagsForJob } from '../../../packages/core/dist/storage/engineLibrary.js';
import { onlyKeys, projectLite } from './routes.js';
import type { ProxyQueue } from './proxy.js';
import type { RiwayatSignal } from './riwayat.js';
import { sendBytes } from './stream.js';
import { Readable } from 'node:stream';

/**
 * U6 engine runner routes (KONTRAK-ENGINE v0.3). The engine (Python, `D:\VIBECODING\remotion`)
 * runs as a child process, one job at a time per server (Whisper is CPU/GPU heavy); others wait.
 * Its plan only reaches the timeline through the normal Copilot path (source `engine`): diff →
 * the team approves → one undo step. Nothing is rendered here.
 */
export function engineRoutes(ws: Workspace, opts: { copilot: Copilot; config: EngineConfig | null; onError?: (e: unknown) => void; riwayat?: RiwayatSignal; proxies?: ProxyQueue; gate?: BebanGate }): Route[] {
  return createEngine(ws, opts).routes;
}

/**
 * The engine runner + its routes. `stopAll` (server stop) cancels queued jobs, kills the running
 * engine (and its Whisper / FFmpeg children) and waits for it, so no Python outlives the server
 * and a restarted server never finds a live job it would settle as an orphan (audit Jenius #2).
 */
export function createEngine(ws: Workspace, opts: { copilot: Copilot; config: EngineConfig | null; onError?: (e: unknown) => void; riwayat?: RiwayatSignal; proxies?: ProxyQueue; gate?: BebanGate; onSettled?: (s: EngineStatus) => void }): { routes: Route[]; stopAll: () => Promise<void>; sweepOrphans: () => Promise<number>; enqueue: (projectId: string, prepare: () => Promise<EngineStatus>, meta?: { batch?: string }) => Promise<EngineStatus>; isActive: (projectId: string, jobId: string) => boolean } {
  const queue: { project_id: string; job_id: string; mode: EngineMode; batch?: string }[] = [];
  /** C4: nama batch yang sedang disusun (berjalan, antre, atau baru disiapkan): Susun kedua ditolak. */
  let batchJalan: string | null = null;
  const batchDisiapkan = new Set<string>();
  const batchSibuk = (b: string) => batchJalan === b || batchDisiapkan.has(b) || queue.some((q) => q.batch === b);
  let voices: { at: number; list: TtsOptions } | null = null;
  const active = new Map<string, AbortController>();
  /**
   * R25b: the media an engine plan / approved Batch variant brings into a project get their light
   * preview copy in the background right away (makeProxy decides whether one is needed), so the
   * editor never opens on footage the browser cannot play. One FFmpeg at a time, low priority.
   */
  const proxyMedia = (ops: readonly unknown[]) => {
    if (!opts.proxies) return;
    const seen = new Set<string>();
    for (const o of ops) {
      const vid = (o as { media?: { version_id?: unknown } } | null)?.media?.version_id;
      if (typeof vid === 'string' && !seen.has(vid)) {
        seen.add(vid);
        void opts.proxies.enqueue(ws, vid);
      }
    }
  };
  /** Requests preparing a job right now, per project: never "orphans" (Checkpoint I H1, audit Jenius #4). */
  const preparing = new Map<string, number>();
  let running = false;
  let current: Promise<void> | null = null;
  let stopping = false;
  const key = (p: string, j: string) => `${p}/${j}`;
  // `engine daftar_batch` spawns Python: one at a time, answer reused for a few seconds, dropped
  // when a job (Pisah Audio) may have changed the engine's konten/.
  type BatchList = { tersedia: boolean; batches: Awaited<ReturnType<typeof listEngineBatches>>; alasan: string | null };
  let batchCache: { at: number; value: BatchList } | null = null;
  let batchFlight: Promise<BatchList> | null = null;

  const pump = () => {
    if (running || stopping || !opts.config) return;
    const next = queue.shift();
    if (!next) return;
    running = true;
    const ac = new AbortController();
    active.set(key(next.project_id, next.job_id), ac);
    const cfg = opts.config;
    batchJalan = next.batch ?? null;
    // A11: mesin ikut batas bersama "maks 2 kerja berat" (dengan render dan pratinjau).
    const jalankan = () =>
      runEngineJob(ws, cfg, next.project_id, next.job_id, {
        mode: next.mode,
        signal: ac.signal,
        // Batch lama tanpa tanda gambar diam dicek dulu sekali (prioritas rendah), tanpa tombol baru.
        ...(next.mode === 'batch' ? { sebelumMulai: ({ batch, signal }: { batch: string; signal?: AbortSignal }) => cekBekuBatchLama(cfg, batch, signal ? { signal } : {}) } : {}),
      });
    current = (opts.gate ? opts.gate.acquire(ac.signal).then((lepas) => jalankan().finally(lepas)) : jalankan())
      // §29: Ganti Outfit continues in the app (pictures, then the rakit job) when a stage ends.
      .then((s) => opts.onSettled?.(s))
      .catch((e: unknown) => opts.onError?.(e))
      .finally(() => {
        active.delete(key(next.project_id, next.job_id));
        batchCache = null;
        batchJalan = null;
        running = false;
        current = null;
        pump();
      });
  };
  /**
   * Server start (audit Jenius #9): jobs a previous server left waiting / running are settled now,
   * not only when someone opens them — their leases are freed and Pisah Audio's copies removed.
   */
  const sweepOrphans = async () => {
    let n = 0;
    for (const p of await listProjectIds(ws).catch(() => [] as string[])) {
      for (const s of await listEngineJobs(ws, p).catch(() => [])) {
        if (s.state !== 'menunggu' && s.state !== 'berjalan') continue;
        if ((await live(s)) !== s) n++;
      }
    }
    return n;
  };
  /** Prepare a job (counted as "preparing" for the orphan check) and put it in the queue. */
  const enqueue = async (projectId: string, prepare: () => Promise<EngineStatus>, meta: { batch?: string } = {}): Promise<EngineStatus> => {
    if (queue.length >= 20) throw new ApiError(429, 'BUSY', 'Antrean mesin penuh (20); tunggu dulu');
    if (stopping) throw new ApiError(409, 'BUSY', 'Server sedang dihentikan; coba lagi sebentar lagi');
    // C4: dua klik Susun (dua orang / dua tab) untuk batch yang sama tidak boleh jalan dua kali.
    if (meta.batch && batchSibuk(meta.batch)) throw new ApiError(409, 'BUSY', 'Batch ini sedang disusun (mungkin oleh anggota tim lain atau di jendela lain). Tunggu sampai selesai, atau batalkan dulu.');
    if (meta.batch) batchDisiapkan.add(meta.batch);
    preparing.set(projectId, (preparing.get(projectId) ?? 0) + 1);
    try {
      const status = await prepare();
      queue.push({ project_id: status.project_id, job_id: status.job_id, mode: status.mode, ...(meta.batch ? { batch: meta.batch } : {}) });
      // Dari sini batch tercatat di antrean, jadi pemesanan sementara dilepas sebelum pump() jalan.
      if (meta.batch) batchDisiapkan.delete(meta.batch);
      pump();
      return status;
    } finally {
      if (meta.batch) batchDisiapkan.delete(meta.batch);
      const left = (preparing.get(projectId) ?? 1) - 1;
      if (left > 0) preparing.set(projectId, left);
      else preparing.delete(projectId);
    }
  };
  const stopAll = async () => {
    stopping = true;
    for (const q of queue.splice(0)) {
      const s = await readEngineStatus(ws, q.project_id, q.job_id).catch(() => null);
      if (s) await settleOrphanJob(ws, s, 'Server dihentikan sebelum job ini mulai; jalankan lagi').catch((e: unknown) => opts.onError?.(e));
    }
    for (const ac of active.values()) ac.abort();
    await current;
  };

  /** Jobs this server is not running or queueing were left by a previous server: settle them. */
  const live = async (s: EngineStatus) =>
    active.has(key(s.project_id, s.job_id)) || (preparing.get(s.project_id) ?? 0) > 0 || queue.some((q) => q.project_id === s.project_id && q.job_id === s.job_id) ? s : settleOrphanJob(ws, s);
  const jobParam = (j: string | undefined) => {
    if (!isJobId(j)) throw new ApiError(404, 'NOT_FOUND', 'Job mesin tidak ditemukan');
    return j;
  };
  const batchParam = (b: string | undefined) => {
    if (!isBatchName(b)) throw new ApiError(404, 'NOT_FOUND', 'Batch tidak ditemukan');
    return b;
  };
  /** 25 Nov "Objek di depan teks": per project/clip progress of step 1 (picture) → engine job. */
  type DepanTask = { clip_id: string; state: 'antre' | 'gambar' | 'mesin' | 'gagal'; at: number; job_id?: string; sumber?: { media_id: string; version_id: string }; dari_ms?: number; durasi_ms?: number; pesan?: string };
  const depanTasks = new Map<string, DepanTask>();
  let depanChain: Promise<void> = Promise.resolve();
  const needEngine = () => {
    if (!opts.config) throw new ApiError(409, 'ENGINE_MISSING', 'Mesin belum dipasang di server ini (set MOTION_ENGINE_ROOT ke folder repo mesin)');
    return opts.config;
  };

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/engine',
      handle: async () => ({ installed: !!opts.config, running: running ? 1 : 0, waiting: queue.length }),
    },
    {
      // R34: the engine's voices (`engine tts` daftar_suara), cached 10 minutes.
      method: 'GET',
      path: '/api/engine/suara',
      handle: async () => {
        if (!opts.config) return { tersedia: false, suara: [], model: [], gaya: [] };
        if (!voices || Date.now() - voices.at > 600_000) voices = { at: Date.now(), list: await listTtsOptions(opts.config).catch((): TtsOptions => ({ suara: [], model: [], gaya: [] })) };
        return { tersedia: true, ...voices.list };
      },
    },
    {
      // R34: a finished "VO Gen" job → its voice over (imported into Media + Brand Kit on first read).
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/tts',
      handle: async ({ params }) => ({ tts: await readTtsResult(ws, params.project_id!, jobParam(params.job_id)) }),
    },
    {
      // §36: the finished parts of a long "VO Gen" story → one take.
      method: 'POST',
      path: '/api/projects/:project_id/engine/tts-gabung',
      handle: async ({ params, req }) => ({ tts: await joinTtsParts(ws, params.project_id!, ((await readJsonBody(req)) as { job_ids?: unknown } | null)?.job_ids) }),
    },
    {
      // Suara owner (§23): the samples the owner picked (ordinary shared Media).
      method: 'GET',
      path: '/api/suara-owner',
      handle: async ({ url }) => ({ suara_owner: await readSuaraOwner(ws, url.searchParams.get('profil')) }),
    },
    {
      method: 'POST',
      path: '/api/suara-owner/contoh',
      handle: async ({ req, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh mengubah contoh suara');
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        onlyKeys(body, ['contoh', 'profil']);
        return { suara_owner: await addSuaraOwner(ws, body.contoh, body.profil) };
      },
    },
    {
      method: 'DELETE',
      path: '/api/suara-owner/contoh/:media_id',
      handle: async ({ params, url, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh mengubah contoh suara');
        return { suara_owner: await removeSuaraOwner(ws, params.media_id!, url.searchParams.get('profil')) };
      },
    },
    {
      // Suara owner (§23): a finished check/training job → its report (example takes into Media).
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/suara-profil',
      handle: async ({ params }) => ({ suara_profil: await readSuaraProfilResult(ws, params.project_id!, jobParam(params.job_id)) }),
    },
    {
      // R35: a finished visual tool job → its result (made files imported into Media on first read).
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/visual',
      handle: async ({ params }) => ({ visual: await readVisualResult(ws, params.project_id!, jobParam(params.job_id)) }),
    },
    {
      // 25 Nov "Objek di depan teks": render the picture under the text, then the engine's
      // hapus_latar cuts the subject from it (background, one at a time, low priority). The editor
      // polls GET …/depan/:clip_id, then the engine job, then saves `set_depan` (hybrid: a proposal).
      method: 'POST',
      path: '/api/projects/:project_id/depan',
      handle: async ({ req, params, actor }) => {
        needEngine();
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        onlyKeys(body, ['clip_id']);
        const clipId = typeof body.clip_id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(body.clip_id) ? body.clip_id : null;
        if (!clipId) throw new ApiError(400, 'EDIT_INVALID', 'clip_id tidak valid');
        const pid = params.project_id!;
        await readProject(ws, pid);
        const key = `${pid}/${clipId}`;
        const cur = depanTasks.get(key);
        if (cur && (cur.state === 'gambar' || cur.state === 'antre')) return { depan: cur };
        const task: DepanTask = { clip_id: clipId, state: 'antre', at: Date.now() };
        depanTasks.set(key, task);
        depanChain = depanChain.then(async () => {
          task.state = 'gambar';
          try {
            const src = await depanSource(ws, { project_id: pid, clip_id: clipId, actor: 'user' });
            const input = validateEngineJob({ project_id: pid, mode: 'visual', ref: src.sumber, visual: { alat: 'hapus_latar', kualitas: 'cepat', fps: DEPAN_FPS } });
            const job = await enqueue(pid, () => prepareEngineJob(ws, input));
            Object.assign(task, { state: 'mesin', job_id: job.job_id, sumber: src.sumber, dari_ms: src.dari_ms, durasi_ms: src.durasi_ms });
          } catch (e) {
            task.state = 'gagal';
            task.pesan = e instanceof Error ? e.message.slice(0, 300) : 'gagal';
            opts.onError?.(e);
          }
        });
        return { depan: task };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/depan/:clip_id',
      handle: async ({ params }) => {
        const t = depanTasks.get(`${params.project_id}/${params.clip_id}`);
        if (!t) throw new ApiError(404, 'NOT_FOUND', 'Belum ada proses objek di depan teks untuk klip ini');
        return { depan: t };
      },
    },
    {
      // R34: the known text + sentence/word times of a VO media (subtitles without Whisper).
      method: 'GET',
      path: '/api/vo/:version_id',
      handle: async ({ params }) => ({ vo: await readVoIndex(ws, params.version_id!) }),
    },
    {
      // R25: projects whose newest Generate plan is ready but not applied (label in the lists).
      method: 'GET',
      path: '/api/engine/rencana-tertunda',
      handle: async () => {
        // Open lag (Des): the engine jobs first (one folder listing); only a project with a ready
        // job needs its summary, and that comes from the stat-keyed cache, not a manifest parse.
        const tertunda: { project_id: string; job_id: string; mode: EngineMode }[] = [];
        for (const id of await listProjectIds(ws)) {
          const jobs = await listEngineJobs(ws, id).catch(() => []);
          if (!jobs.some((j) => j.state === 'siap' && j.finished_at)) continue;
          const l = await projectLite(ws, id);
          if (!l) continue;
          const m = { updated_at: l.updated_at, status: l.status, ...(l.variant ? { variant: l.variant } : {}), timeline: { tracks: l.empty ? [] : [{ clips: [null] }] } };
          const p = pendingPlan(m, jobs);
          if (p) tertunda.push({ project_id: id, job_id: p.job_id, mode: p.mode });
        }
        return { tertunda };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs',
      handle: async ({ params }) => {
        await readProject(ws, params.project_id!);
        const jobs = await listEngineJobs(ws, params.project_id!);
        return { jobs: await Promise.all(jobs.map(live)) };
      },
    },
    {
      method: 'POST',
      path: '/api/projects/:project_id/engine/jobs',
      handle: async ({ req, params, actor, role }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const body = await readJsonBody(req);
        // Aturan peran memberi semua peran jalan ke sini; hanya mode batch yang terbuka untuk Reviewer.
        // Memisah video bahan (mode 'pisah') ikut terbuka: itu langkah awal halaman Batch (proyek fitur batch, dicek di bawah).
        const modeBody = (body as { mode?: unknown } | null)?.mode;
        if (role === 'reviewer' && modeBody !== 'batch' && modeBody !== 'pisah') {
          throw new ApiError(403, 'FORBIDDEN', 'Peran Reviewer tidak boleh melakukan ini');
        }
        if (role === 'reviewer' && (modeBody === 'pisah' || modeBody === 'batch') && (await readProject(ws, params.project_id!)).fitur !== 'batch') {
          throw new ApiError(403, 'FORBIDDEN', 'Peran Reviewer tidak boleh melakukan ini');
        }
        needEngine();
        // Ganti Outfit dan Beat Spot ikut video contoh punya rute sendiri (kunci AI, perkiraan biaya, penahan gambar, pola dari server):
        // lewat rute umum angka pola dari browser dan gambar AI berbayar bisa lolos, jadi ditolak di sini.
        const modeMinta = (body as { mode?: unknown } | null)?.mode;
        if (modeMinta === 'outfit' || modeMinta === 'pola') throw new ApiError(400, 'BAD_REQUEST', 'Pakai halaman Ganti Outfit atau Beat Spot untuk pekerjaan ini');
        const input = validateEngineJob({ ...(body as object), project_id: params.project_id });
        // The team's shot exclusions live here (app side); the engine gets them in job.json.
        if (input.batch) {
          const kecuali = await readShotExclusions(ws, input.batch.batch);
          if (kecuali.length) input.batch.kecualikan_shot = kecuali;
          // Des 2026: the owner's claim tags per shot (footage follows the VO) → job.json `koreksi_shot`.
          const koreksi = await shotTagsForJob(ws, input.batch.batch);
          if (koreksi) input.batch.koreksi_shot = koreksi;
        }
        const job = await enqueue(input.project_id, () => prepareEngineJob(ws, input), input.batch ? { batch: input.batch.batch } : {});
        // Suara owner: the removals this job carries are delivered (the engine forgets them).
        if (input.suara_profil?.hapus_contoh?.length) await clearSuaraOwnerRemovals(ws, input.suara_profil.hapus_contoh, input.suara_profil.profil);
        return { job };
      },
    },
    {
      // R1 (hybrid): "Tetap lanjut" after a refusal because the audio sounded like a song — a new
      // Generate job with the same inputs and the engine's song check skipped.
      method: 'POST',
      path: '/api/projects/:project_id/engine/jobs/:job_id/lanjut',
      handle: async ({ params, actor }) => {
        needEngine();
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const job = jobParam(params.job_id);
        return { job: await enqueue(params.project_id!, () => continueRefusedJob(ws, params.project_id!, job)) };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id',
      handle: async ({ params }) => {
        const s = await live(await readEngineStatus(ws, params.project_id!, jobParam(params.job_id)));
        // A2: kalau Batch Remix ditolak ("tidak ada varian"), sebab-sebabnya ikut (kalimat biasa, siap tampil).
        const penolakan = s.state === 'ditolak' && s.mode === 'batch' ? await readPenolakanBatch(ws, s.project_id, s.job_id).catch(() => null) : null;
        return { job: s, log: s.state === 'gagal' ? await readEngineLog(ws, s.project_id, s.job_id, opts.config) : null, penolakan };
      },
    },
    {
      method: 'POST',
      path: '/api/projects/:project_id/engine/jobs/:job_id/cancel',
      handle: async ({ params, role }) => {
        const job = jobParam(params.job_id);
        // Aturan peran memberi semua peran jalan ke sini; Reviewer hanya boleh membatalkan Susun batch.
        if (role === 'reviewer' && (!['batch', 'pisah'].includes((await readEngineStatus(ws, params.project_id!, job)).mode) || (await readProject(ws, params.project_id!)).fitur !== 'batch')) throw new ApiError(403, 'FORBIDDEN', 'Peran Reviewer tidak boleh melakukan ini');
        const k = key(params.project_id!, job);
        const qi = queue.findIndex((q) => key(q.project_id, q.job_id) === k);
        // Kalimat dan penanda baru hanya untuk Susun batch/pisah; mode lain tetap seperti dulu.
        const status = await readEngineStatus(ws, params.project_id!, job).catch((e: unknown) => {
          if (qi >= 0) throw e;
          return null;
        });
        const batchan = !!status && ['batch', 'pisah'].includes(status.mode);
        if (qi >= 0 && status) {
          queue.splice(qi, 1);
          return { job: batchan ? await settleOrphanJob(ws, status, 'Dibatalkan oleh pemakai sebelum mulai.', true) : await settleOrphanJob(ws, status, 'Dibatalkan pengguna sebelum mulai') };
        }
        const ac = active.get(k);
        if (!ac) throw new ApiError(409, 'NOT_RUNNING', batchan ? 'Pekerjaan ini sudah tidak berjalan' : 'Job tidak sedang berjalan');
        if (!batchan) ac.abort();
        else ac.abort(DIBATALKAN_PEMAKAI);
        return { ok: true };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/batch',
      handle: async ({ params }) => {
        const job = jobParam(params.job_id);
        // Checkpoint I L2: the media map holds local paths — the browser does not need it (dropped
        // by readEngineBatchView, which also adds the per-sentence shot breakdown).
        return { batch: await readEngineBatchView(ws, params.project_id!, job), decisions: await readBatchDecisions(ws, params.project_id!, job) };
      },
    },
    {
      // U5: the team approves / strikes rows; approved rows become approved variant projects.
      method: 'POST',
      path: '/api/projects/:project_id/engine/jobs/:job_id/batch/decide',
      handle: async ({ req, params, svc, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menyetujui batch');
        const body = await readJsonBody(req);
        onlyKeys(body, ['rows']);
        const job = jobParam(params.job_id);
        const r = await svc.decideBatch({ project_id: params.project_id!, job_id: job, rows: body.rows, config: opts.config, actor });
        // R6: the rows decided in THIS request go to the engine's usage history (best effort).
        const sent = (Array.isArray(body.rows) ? body.rows : []) as { varian?: unknown; status?: unknown }[];
        const decided = sent.filter((x) => typeof x?.varian === 'string' && r.result[x.varian]?.status === x.status).map((x) => ({ varian: x.varian as string, status: x.status as string }));
        if (decided.length) void opts.riwayat?.decided(params.project_id!, job, decided);
        // R25b: the clips of the variant projects made now get their preview copies.
        for (const d of decided) {
          const pid = r.result[d.varian]?.project_id;
          if (d.status !== 'disetujui' || !pid) continue;
          const v = await readProject(ws, pid).catch(() => null);
          if (v) proxyMedia(v.timeline.tracks.flatMap((t) => t.clips));
        }
        return { decisions: r.result };
      },
    },
    {
      method: 'POST',
      path: '/api/projects/:project_id/engine/jobs/:job_id/plan',
      handle: async ({ req, params, actor }) => {
        const body = await readJsonBody(req);
        onlyKeys(body, ['variant']);
        const job = jobParam(params.job_id);
        const s = await readEngineStatus(ws, params.project_id!, job);
        if (s.state !== 'siap') throw new ApiError(409, 'NOT_READY', 'Rencana mesin belum siap');
        if (s.mode === 'pisah') throw new ApiError(400, 'BAD_REQUEST', 'Pisah Audio tidak punya rencana edit');
        if (s.mode === 'transfer') throw new ApiError(400, 'BAD_REQUEST', 'Motion Transfer tidak punya rencana edit');
        const variant = body.variant === undefined ? undefined : typeof body.variant === 'string' ? body.variant : undefined;
        const p = await loadEnginePlan(ws, opts.config, params.project_id!, job, variant);
        proxyMedia(p.ops);
        // Beat Spot dibuat ulang di proyek yang sama: draf baru MENGGANTI isi Edit yang lama. Dulu hanya ditambahkan, jadi
        // lagu/klip lama bertabrakan (EDIT_INVALID). Penerapannya tetap satu langkah batal; tim diberi tahu lebih dulu.
        const proyek = await readProject(ws, params.project_id!);
        const klipLama = proyek.fitur === 'beatspot' && (s.mode === 'outfit' || s.mode === 'beatspot') ? proyek.timeline.tracks.flatMap((t) => t.clips.map((c) => c.clip_id)) : [];
        const ops = klipLama.length ? [{ op: 'delete_clips', clip_ids: klipLama }, ...p.ops] : p.ops;
        const r = p.rencana as { hook?: { teks?: unknown }; durasi?: { akhir?: unknown }; peringatan?: unknown; ragu?: unknown; menunggu_u3?: unknown };
        const list = (x: unknown) => (Array.isArray(x) ? x : []);
        const warnings = [
          ...(klipLama.length ? [`Isi Edit yang lama (${klipLama.length} klip) diganti draf ini. Bisa dibatalkan 1 langkah di Edit.`] : []),
          // Kontrak §34.2: `pesan` sudah kalimat biasa dan memuat saran; kode lama hanya untuk mesin lama.
          ...list(r.peringatan).map((w) => {
            const pesan = (w as { pesan?: unknown }).pesan;
            return typeof pesan === 'string' && pesan.trim() ? scrubPaths(pesan).trim().slice(0, 400) : `Mesin: ${String((w as { jenis?: unknown }).jenis ?? 'peringatan')} "${String((w as { teks?: unknown }).teks ?? '')}" di ${String((w as { detik?: unknown }).detik ?? '?')} dtk`;
          }),
          ...list(r.ragu).map((w) => `Periksa kata "${String((w as { teks?: unknown }).teks ?? '')}" di ${String((w as { detik?: unknown }).detik ?? '?')} dtk (${String((w as { alasan?: unknown }).alasan ?? 'ragu')})`),
          ...(list(r.menunggu_u3).length ? [`Efek dilewati mode kompat: ${list(r.menunggu_u3).map(String).join(', ')}`] : []),
        ];
        const hook = typeof r.hook?.teks === 'string' ? `Hook "${r.hook.teks}"` : 'Draf otomatis';
        const dur = typeof r.durasi?.akhir === 'number' ? `, ${r.durasi.akhir.toFixed(1).replace('.', ',')} dtk` : '';
        const out = await opts.copilot.propose({
          project_id: params.project_id!,
          source: 'engine',
          prompt: `Draf ${await labelDrafMesin(ws, params.project_id!, job, s.mode)} ${job}${variant ? ` ${variant}` : ''}`,
          ops,
          rationale: `${hook}${dur}. Disusun mesin; render ditahan sampai disetujui.`,
          warnings,
        });
        await audit(ws, { op: 'engine.plan', actor, outcome: 'ok', project_id: params.project_id!, job_id: job, plan_id: out.plan.plan_id, imported: p.imported.length });
        return { ...out, rencana: p.rencana, qc: p.qc, ganti_klip: klipLama.length };
      },
    },
    {
      // R16 Beat Spot: the engine's cut report + the settings the job ran with + its files.
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/beatspot',
      handle: async ({ params }) => ({ beatspot: await readBeatspotView(ws, params.project_id!, jobParam(params.job_id)) }),
    },
    {
      // Hybrid: run Beat Spot again on the same files with the team's order / exclusions / people.
      method: 'POST',
      path: '/api/projects/:project_id/engine/jobs/:job_id/beatspot/ulang',
      handle: async ({ req, params, actor }) => {
        needEngine();
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const body = await readJsonBody(req);
        onlyKeys(body, ['beatspot']);
        const job = jobParam(params.job_id);
        return { job: await enqueue(params.project_id!, () => rerunBeatspot(ws, params.project_id!, job, body.beatspot)) };
      },
    },
    {
      // R11 Motion Transfer: the scenes (engine split + the team's deletes / merges).
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/transfer',
      handle: async ({ params }) => ({ transfer: await readTransferView(ws, params.project_id!, jobParam(params.job_id)) }),
    },
    {
      // Hybrid: the team deletes / merges scenes or goes back to the engine's split.
      method: 'POST',
      path: '/api/projects/:project_id/engine/jobs/:job_id/transfer/edit',
      handle: async ({ req, params, actor, user }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh mengubah adegan');
        const body = await readJsonBody(req);
        onlyKeys(body, ['aksi', 'id', 'expected_versi']);
        return { transfer: await editTransfer(ws, { project_id: params.project_id!, job_id: jobParam(params.job_id), aksi: body.aksi, id: body.id, expected_versi: body.expected_versi, by: user?.name ?? null }) };
      },
    },
    {
      // One scene frame (the page fetches it with the session header, then shows / downloads it).
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/transfer/gambar/:no',
      handle: async ({ req, res, params }) => {
        const no = /^\d{1,4}$/.test(params.no ?? '') ? Number(params.no) : -1;
        const img = await readTransferImage(ws, params.project_id!, jobParam(params.job_id), no);
        await sendBytes(req, res, { size: img.bytes.length, mime: img.mime, open: async (r) => Readable.from(r ? img.bytes.subarray(r.start, r.end + 1) : img.bytes) });
        return undefined;
      },
    },
    {
      // Pisah Audio result: which files got video / vocals / music (no local paths).
      method: 'GET',
      path: '/api/projects/:project_id/engine/jobs/:job_id/pisah',
      handle: async ({ params }) => ({ pisah: await readPisahResult(ws, params.project_id!, jobParam(params.job_id)) }),
    },
    {
      // Batch dropdown (fitur 2): `engine daftar_batch`. An engine without it = free text in the form.
      method: 'GET',
      path: '/api/engine/batches',
      handle: async () => {
        const cfg = needEngine();
        if (batchCache && Date.now() - batchCache.at < 5000) return batchCache.value;
        batchFlight ??= listEngineBatches(cfg)
          .then((batches): BatchList => ({ tersedia: true, batches, alasan: null }))
          .catch((e: unknown): BatchList => ({ tersedia: false, batches: [], alasan: e instanceof Error ? e.message : String(e) }))
          .then((value) => {
            batchCache = { at: Date.now(), value };
            return value;
          })
          .finally(() => {
            batchFlight = null;
          });
        return batchFlight;
      },
    },
    {
      // Shot Library (fitur 5): labels per shot + the team's exclusions.
      method: 'GET',
      path: '/api/engine/batches/:batch/shots',
      handle: async ({ params }) => {
        const cfg = needEngine();
        const batch = batchParam(params.batch);
        return { library: await readShotLibrary(cfg, batch), kecualikan: await readShotExclusions(ws, batch), tag: await readShotTags(ws, batch) };
      },
    },
    {
      // Engine-made thumbnails as data URLs (an <img> cannot send the session's Authorization).
      method: 'GET',
      path: '/api/engine/batches/:batch/thumbs',
      handle: async ({ params, url }) => {
        const cfg = needEngine();
        const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
        if (!ids.length) throw new ApiError(400, 'BAD_REQUEST', 'Daftar potongan yang diminta kosong.');
        return { thumbs: await readShotThumbs(cfg, batchParam(params.batch), ids) };
      },
    },
    {
      method: 'POST',
      path: '/api/engine/batches/:batch/kecualikan',
      handle: async ({ req, params, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh mengubah daftar potongan');
        const body = await readJsonBody(req);
        // `shots` = seluruh daftar (cara lama); `tambah` / `hapus` = hanya perubahan orang ini (C5), aman bila dua orang menyunting bersamaan.
        onlyKeys(body, ['shots', 'tambah', 'hapus']);
        return { kecualikan: await setShotExclusions(ws, { batch: batchParam(params.batch), shots: body.shots, tambah: body.tambah, hapus: body.hapus, actor }) };
      },
    },
    {
      // Des 2026: the owner's claim tags per shot (which shots SHOW "anti kusut", "melar", …). Semua
      // peran (keputusan owner 16 Des, tanpa tingkatan): they steer every Batch Remix built from this batch. One shot (`set`) or many (`shots` +
      // `tambah` / `hapus`). The engine gets them in job.json as `koreksi_shot`.
      method: 'POST',
      path: '/api/engine/batches/:batch/tag',
      handle: async ({ req, params, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menandai klaim potongan');
        const body = await readJsonBody(req);
        onlyKeys(body, ['set', 'shots', 'tambah', 'hapus']);
        const b = body as Record<string, unknown>;
        return { tag: await setShotTags(ws, { batch: batchParam(params.batch), set: b.set, shots: b.shots, tambah: b.tambah, hapus: b.hapus, actor }) };
      },
    },
  ];
  const isActive = (p: string, j: string) => active.has(key(p, j)) || queue.some((q) => q.project_id === p && q.job_id === j);
  return { routes, stopAll, sweepOrphans, enqueue, isActive };
}
