import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Route } from '../app.js';
import { type Workspace, createProject, engineJobDir, isJobId, listProjectIds, readEngineStatus, readProject, readTransferView, tandaiTransferUtuh } from '../core.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import { MT2_DURASI_MAX, MT2_DURASI_MIN, MT2_MAKS_LOKASI_PUSTAKA, MT2_MAKS_TAMBAHAN, type Mt2AturProyek, type Mt2CatatanKeputusan, type Mt2Deps, type Mt2MesinGambar, type Mt2ProyekInti, type Mt2ProyekRingkas, type Mt2Ref } from './kontrak.js';
import { perbaikiAdeganTerhenti, rapikanPerintah } from './adegan.js';
import { mulaiAmbilMusik, perbaikiMusikTerhenti } from './musik.js';
import { bacaInti, bacaKarakter, bacaPustakaLokasi, baruId, catatKeputusan, cekId, dirProyek, fileProyek, ubahJson } from './simpan.js';
import { bacaRef, bungkusStorage, muatInti, olehDari, ringkasProyek, susunProyekView } from './tampilan.js';

/**
 * Motion Transfer v2 project (team produk-variasi-adegan; DESAIN-TEKNIS §4.3, §5).
 * One MT2 project = one Motion Studio project (fitur 'transfer') + `03_PROJECT/mt2/proyek.json`
 * (Mt2ProyekInti). Step 1 reuses the engine transfer job (POST /api/projects/:id/engine/jobs mode
 * 'transfer'); `atur { transfer_job_id }` links it, and reading the project copies referensi +
 * durasi_contoh from the job once it is ready and starts the music extraction (musik.ts).
 * Every answer with a project returns susunProyekView (tampilan.ts). Writes ONLY proyek.json.
 */

const MESIN: readonly Mt2MesinGambar[] = ['otomatis', 'gpt_image', 'nano_9router', 'nano_banana'];
const ATUR_KEYS = ['expected_revision', 'transfer_job_id', 'utuh', 'karakter_id', 'lokasi_ids', 'mesin_gambar', 'mesin_gerak', 'wajah', 'perintah_tambahan', 'durasi_target'];
const bad = (m: string) => new ApiError(400, 'BAD_REQUEST', m);

/** The reference video of an engine job (`$sumber` in refs.json), or null. */
async function referensiJob(ws: Workspace, projectId: string, jobId: string): Promise<Mt2Ref | null> {
  const f = path.join(engineJobDir(ws, projectId, jobId), 'refs.json');
  const raw = await fsp.readFile(f, 'utf8').catch(() => null);
  if (!raw) return null;
  try {
    return bacaRef(((JSON.parse(raw) as { refs?: Record<string, unknown> }).refs ?? {}).$sumber);
  } catch {
    return null;
  }
}

/**
 * Lazy sync of step 1 (called when the project is read): once the linked transfer job is ready, copy
 * the reference video + its length into proyek.json and start taking the music. Idempotent.
 */
export async function sinkronTransfer(ws: Workspace, deps: Mt2Deps, projectId: string): Promise<void> {
  const inti = await bacaInti(ws, projectId);
  const jobId = inti?.transfer_job_id;
  if (!inti || !jobId || inti.durasi_contoh !== null) return;
  const st = await readEngineStatus(ws, projectId, jobId).catch(() => null);
  if (!st || st.mode !== 'transfer' || st.state !== 'siap') return;
  const tv = await readTransferView(ws, projectId, jobId).catch(() => null);
  if (!tv) return;
  const durasi = tv.durasi > 0 ? tv.durasi : tv.adegan.reduce((n, a) => n + a.durasi, 0);
  if (!(durasi > 0)) return;
  const referensi = await referensiJob(ws, projectId, jobId);
  await ubahJson<Mt2ProyekInti | null>(fileProyek(ws, projectId, 'proyek'), null, (cur) => {
    if (!cur || cur.transfer_job_id !== jobId || cur.durasi_contoh !== null) return;
    cur.referensi = referensi;
    cur.durasi_contoh = Math.round(durasi * 100) / 100;
    cur.revision += 1;
    cur.updated_at = deps.now();
  });
  await mulaiAmbilMusik(ws, deps, projectId);
}

/**
 * The person, place and face choice of the brand's newest Motion Transfer project (only what still exists):
 * a new project starts with them, so the team only brings the clothes. Everything stays changeable.
 */
async function bahanTerakhir(ws: Workspace, brandId: string): Promise<Pick<Mt2ProyekInti, 'karakter_id' | 'lokasi_ids' | 'wajah'> | null> {
  let baru: Mt2ProyekInti | null = null;
  for (const id of await listProjectIds(ws)) {
    const inti = await bacaInti(ws, id).catch(() => null);
    if (inti && inti.brand_id === brandId && inti.karakter_id && inti.updated_at >= (baru?.updated_at ?? 0)) baru = inti;
  }
  if (!baru?.karakter_id) return null;
  const kar = await bacaKarakter(ws, brandId, baru.karakter_id).catch(() => null);
  const siap = new Set((await bacaPustakaLokasi(ws, brandId)).lokasi.filter((l) => l.gambar.status === 'siap').map((l) => l.lokasi_id));
  return { karakter_id: kar ? kar.karakter_id : null, lokasi_ids: baru.lokasi_ids.filter((l) => siap.has(l)), ...(baru.wajah ? { wajah: baru.wajah } : {}) };
}

const angka = (v: unknown, apa: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(`${apa} harus angka`);
  return v;
};

export const proyekRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/proyek';
  /** Everything a read of the project does before answering. */
  const muat = async (pid: string) => {
    await muatInti(ws, pid);
    await sinkronTransfer(ws, deps, pid);
    await perbaikiMusikTerhenti(ws, deps, pid);
    await perbaikiAdeganTerhenti(ws, deps, pid);
    return susunProyekView(ws, pid, deps.antrean);
  };

  return [
    {
      method: 'GET',
      path: b,
      handle: async () => {
        const ids = await listProjectIds(ws);
        const out: Mt2ProyekRingkas[] = [];
        for (const id of ids) {
          const ada = await fsp.stat(fileProyek(ws, id, 'proyek')).then((s) => s.isFile(), () => false);
          if (!ada) continue;
          try {
            const m = await readProject(ws, id);
            if (m.dihapus) continue; // in Trash
            const inti = await bacaInti(ws, id);
            if (inti) out.push(await ringkasProyek(ws, m.name, inti, deps.antrean));
          } catch (e) {
            deps.onError?.(e); // one broken project never hides the others
          }
        }
        out.sort((x, y) => y.updated_at - x.updated_at);
        return { proyek: out };
      },
    },
    {
      method: 'POST',
      path: b,
      handle: async (ctx) => {
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ['nama', 'brand_id']);
        const nama = typeof body.nama === 'string' ? body.nama.trim() : '';
        if (!nama || nama.length > 120) throw bad('Nama proyek wajib diisi (maksimal 120 huruf)');
        const brandId = cekId(body.brand_id, 'brand_id');
        const projectId = baruId('mt2', deps.now());
        await createProject(ws, { project_id: projectId, name: nama, fitur: 'transfer' });
        const now = deps.now();
        const dulu = await bahanTerakhir(ws, brandId);
        const inti: Mt2ProyekInti = {
          schema: 'mt2-proyek/1',
          project_id: projectId,
          brand_id: brandId,
          revision: 0,
          transfer_job_id: null,
          referensi: null,
          durasi_contoh: null,
          durasi_target: null,
          karakter_id: dulu?.karakter_id ?? null,
          lokasi_ids: dulu?.lokasi_ids ?? [],
          ...(dulu?.wajah ? { wajah: dulu.wajah } : {}),
          mesin_gambar: 'gpt_image',
          mesin_gerak: 'motion_control',
          created_at: now,
          updated_at: now,
        };
        await ubahJson<Mt2ProyekInti | null>(fileProyek(ws, projectId, 'proyek'), null, () => inti);
        return { proyek: await susunProyekView(ws, projectId, deps.antrean) };
      },
    },
    { method: 'GET', path: `${b}/:project_id`, handle: async ({ params }) => ({ proyek: await muat(params.project_id!) }) },
    {
      method: 'POST',
      path: `${b}/:project_id/atur`,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ATUR_KEYS);
        const atur = body as unknown as Mt2AturProyek;
        if (!Number.isInteger(atur.expected_revision)) throw bad('expected_revision wajib (angka bulat)');
        const inti = await muatInti(ws, pid);
        const ubah: Partial<Mt2ProyekInti> = {};
        let gantiContoh = false;
        const log: Omit<Mt2CatatanKeputusan, 'at' | 'oleh' | 'project_id' | 'brand_id'>[] = [];

        if ('transfer_job_id' in body) {
          const j = body.transfer_job_id;
          if (j === null) Object.assign(ubah, { transfer_job_id: null, referensi: null, durasi_contoh: null });
          else {
            if (!isJobId(j)) throw bad('transfer_job_id tidak valid');
            const st = await bungkusStorage(() => readEngineStatus(ws, pid, j)); // 404 when the job does not exist
            if (st.mode !== 'transfer') throw new ApiError(422, 'EDIT_INVALID', 'Job ini bukan Motion Transfer');
            if (j !== inti.transfer_job_id) Object.assign(ubah, { transfer_job_id: j, referensi: null, durasi_contoh: null });
            if (body.utuh === true && j !== inti.transfer_job_id) {
              if (inti.transfer_job_id && deps.antrean.daftar({ project_id: pid }).some((t) => t.state === 'antre' || t.state === 'jalan')) throw new ApiError(409, 'BUSY', 'Gambar atau video proyek ini masih dibuat. Tunggu selesai atau batalkan dulu, baru ganti video contohnya.');
              await bungkusStorage(() => tandaiTransferUtuh(ws, pid, j));
              gantiContoh = inti.transfer_job_id !== null;
            }
          }
        }
        if ('karakter_id' in body) {
          const k = body.karakter_id;
          if (k === null) ubah.karakter_id = null;
          else {
            const id = cekId(k, 'karakter_id');
            if (!(await bacaKarakter(ws, inti.brand_id, id))) throw new ApiError(404, 'NOT_FOUND', 'Karakter tidak ada di pustaka brand ini');
            ubah.karakter_id = id;
          }
        }
        if ('lokasi_ids' in body) {
          const l = body.lokasi_ids;
          if (!Array.isArray(l) || l.length > MT2_MAKS_LOKASI_PUSTAKA) throw bad('lokasi_ids harus daftar');
          const ids = l.map((x) => cekId(x, 'lokasi_id'));
          if (new Set(ids).size !== ids.length) throw bad('Lokasi kembar di daftar');
          const pustaka = await bacaPustakaLokasi(ws, inti.brand_id);
          const ada = new Set(pustaka.lokasi.map((x) => x.lokasi_id));
          const hilang = ids.filter((x) => !ada.has(x));
          if (hilang.length) throw new ApiError(404, 'NOT_FOUND', 'Ada lokasi yang tidak ada di pustaka brand ini');
          ubah.lokasi_ids = ids;
        }
        if ('mesin_gambar' in body) {
          if (!MESIN.includes(body.mesin_gambar as Mt2MesinGambar)) throw bad(`mesin_gambar: ${MESIN.join(', ')}`);
          ubah.mesin_gambar = body.mesin_gambar as Mt2MesinGambar;
          if (ubah.mesin_gambar !== inti.mesin_gambar) log.push({ apa: 'proyek.mesin_gambar', sasaran: 'proyek', dari: inti.mesin_gambar, jadi: ubah.mesin_gambar, skor: null });
        }
        if ('mesin_gerak' in body) {
          if (body.mesin_gerak !== 'omni' && body.mesin_gerak !== 'motion_control' && body.mesin_gerak !== 'mc_cepat') throw bad('mesin_gerak: omni, motion_control, atau mc_cepat');
          ubah.mesin_gerak = body.mesin_gerak;
          const dulu = inti.mesin_gerak ?? 'omni';
          if (ubah.mesin_gerak !== dulu) log.push({ apa: 'proyek.mesin_gerak', sasaran: 'proyek', dari: dulu, jadi: ubah.mesin_gerak, skor: null });
        }
        if ('wajah' in body) {
          if (body.wajah !== 'pakai' && body.wajah !== 'tanpa') throw bad('wajah: pakai atau tanpa');
          ubah.wajah = body.wajah;
          const dulu = inti.wajah ?? 'pakai';
          if (ubah.wajah !== dulu) log.push({ apa: 'proyek.wajah', sasaran: 'proyek', dari: dulu, jadi: ubah.wajah, skor: null });
        }
        if ('perintah_tambahan' in body) {
          const t = body.perintah_tambahan === null ? null : rapikanPerintah(body.perintah_tambahan, MT2_MAKS_TAMBAHAN, 'Perintah tambahan') || null;
          ubah.perintah_tambahan = t;
          const dulu = inti.perintah_tambahan ?? null;
          if (t !== dulu) log.push({ apa: 'proyek.perintah_tambahan', sasaran: 'proyek', dari: dulu, jadi: t, skor: null });
        }
        if ('durasi_target' in body) {
          const d = body.durasi_target;
          if (d === null) ubah.durasi_target = null;
          else {
            const n = angka(d, 'durasi_target');
            if (n < MT2_DURASI_MIN || n > MT2_DURASI_MAX) throw new ApiError(422, 'EDIT_INVALID', `Durasi harus antara ${MT2_DURASI_MIN} dan ${MT2_DURASI_MAX} detik`);
            ubah.durasi_target = Math.round(n * 10) / 10;
          }
          if (ubah.durasi_target !== inti.durasi_target) log.push({ apa: 'proyek.durasi', sasaran: 'proyek', dari: inti.durasi_target, jadi: ubah.durasi_target, skor: null });
        }

        await ubahJson<Mt2ProyekInti | null>(fileProyek(ws, pid, 'proyek'), null, (cur) => {
          if (!cur) throw new ApiError(404, 'NOT_FOUND', 'Proyek Motion Transfer tidak ada');
          if (cur.revision !== atur.expected_revision) throw new ApiError(409, 'CONFLICT', 'Proyek sudah diubah orang lain; muat ulang dulu');
          Object.assign(cur, ubah);
          cur.revision += 1;
          cur.updated_at = deps.now();
        });
        // Another reference video: pictures and clips made from the old one must not count as done (finished videos stay in Media).
        if (gantiContoh) {
          for (const n of ['adegan', 'potongan', 'hasil'] as const) await ubahJson<unknown[]>(fileProyek(ws, pid, n), [], () => []);
          await ubahJson<Record<string, unknown>>(fileProyek(ws, pid, 'qc'), {}, () => ({}));
        }
        for (const l of log) await catatKeputusan(ws, { ...l, oleh: olehDari(ctx), project_id: pid, brand_id: inti.brand_id });
        return { proyek: await muat(pid) };
      },
    },
    {
      method: 'GET',
      path: `${b}/:project_id/keputusan`,
      handle: async ({ params }) => {
        const pid = params.project_id!;
        await muatInti(ws, pid);
        const raw = await fsp.readFile(path.join(dirProyek(ws, pid), 'keputusan.jsonl'), 'utf8').catch(() => '');
        const keputusan: Mt2CatatanKeputusan[] = [];
        for (const l of raw.split('\n').filter(Boolean).slice(-200)) {
          try {
            keputusan.push(JSON.parse(l) as Mt2CatatanKeputusan);
          } catch {
            // a torn last line after a crash: skip
          }
        }
        return { keputusan };
      },
    },
  ];
};
