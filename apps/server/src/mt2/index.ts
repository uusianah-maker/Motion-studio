import type { Route } from '../app.js';
import type { Workspace } from '../core.js';
import type { AiStore } from '../ai/store.js';
import { type ImageAiStore, type ImageEditInput, ImageGenError } from '../ai/imageAi.js';
import { ApiError } from '../errors.js';
import { createMt2Antrean } from './antrean.js';
import { createMt2Biaya } from './biaya.js';
import { createMt2Konfirmasi } from './konfirmasi.js';
import { type Mt2Deps, MT2_MAKS_GAMBAR_BYTES, type Mt2MesinAi, Mt2MesinError } from './kontrak.js';
import { createMt2Mesin } from './mesin.js';
import { mt2SlotRoutes, openMt2Slot } from './slot.js';
import { karakterRoutes } from './karakter.js';
import { lokasiRoutes } from './lokasi.js';
import { proyekRoutes } from './proyek.js';
import { produkRoutes } from './produk.js';
import { musikRoutes } from './musik.js';
import { variasiRoutes } from './variasi.js';
import { adeganRoutes } from './adegan.js';
import { gerakRoutes } from './gerak.js';
import { qcRoutes } from './qc.js';
import { gabungRoutes } from './gabung.js';
import { putarRoutes } from './putar.js';
import { createTautanPublik } from './tautan.js';

/**
 * Motion Transfer v2 wiring (frozen; integrator only). main.ts calls `createMt2` once and adds
 * `routes`; `stop()` cancels the queue on shutdown. Tests pass a fake `mesin` (no paid call ever).
 */
export interface Mt2Options {
  stateDir: string;
  tmpDir: string;
  secretKeyEnv: string | undefined;
  /** https address of the site (MOTION_PUBLIC_URL): Motion Control downloads its inputs from here. */
  publicOrigin?: string | null;
  imageAi: ImageAiStore;
  aiStore: AiStore;
  fetchImpl?: typeof fetch;
  devEndpoints?: boolean;
  /** Tests: replace the AI engines (fakes). */
  mesin?: Mt2MesinAi;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onError?: (e: unknown) => void;
  salinanRingan?: (versionId: string) => Promise<void>;
}

export async function createMt2(ws: Workspace, opts: Mt2Options) {
  const now = opts.now ?? Date.now;
  const slots = await openMt2Slot({ stateDir: opts.stateDir, secretKeyEnv: opts.secretKeyEnv, imageAi: opts.imageAi, aiStore: opts.aiStore, now });
  const mesin =
    opts.mesin ??
    createMt2Mesin({ slots, imageAi: opts.imageAi, aiStore: opts.aiStore, ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}), ...(opts.devEndpoints ? { devEndpoints: true } : {}), ...(opts.sleep ? { sleep: opts.sleep } : {}), now });
  const antrean = createMt2Antrean({ now, ...(opts.onError ? { onError: opts.onError } : {}) });
  const biaya = createMt2Biaya({ stateDir: opts.stateDir, batasHarian: () => slots.batasHarian(), batasPermintaan: () => slots.batasPermintaan(), menunggu: () => antrean.biayaAktif(), now });
  const konfirmasi = createMt2Konfirmasi({ mesin, biaya, now });
  const tautan = await createTautanPublik({ stateDir: opts.stateDir, publicOrigin: opts.publicOrigin ?? null, akar: [ws.root, opts.tmpDir], now });
  const deps: Mt2Deps = { stateDir: opts.stateDir, tmpDir: opts.tmpDir, maxUploadBytes: MT2_MAKS_GAMBAR_BYTES, mesin, antrean, konfirmasi, biaya, now, tautanPublik: tautan.buat, ...(opts.salinanRingan ? { salinanRingan: opts.salinanRingan } : {}), ...(opts.onError ? { onError: opts.onError } : {}) };

  const umum: Route[] = [
    // Header pills for everyone: which engines are ready + spend today (no hints, no prices).
    { method: 'GET', path: '/api/mt2/mesin', handle: async () => ({ mesin: await mesin.status() }) },
    {
      method: 'GET',
      path: '/api/mt2/tugas',
      handle: async ({ url }) => {
        const pid = url.searchParams.get('project_id');
        const bid = url.searchParams.get('brand_id');
        return { tugas: antrean.daftar({ ...(pid ? { project_id: pid } : {}), ...(bid ? { brand_id: bid } : {}) }) };
      },
    },
    {
      method: 'POST',
      path: '/api/mt2/tugas/:tugas_id/batal',
      handle: async ({ params }) => {
        if (!antrean.daftar().some((t) => t.tugas_id === params.tugas_id)) throw new ApiError(404, 'NOT_FOUND', 'Tugas tidak ada');
        return { batal: antrean.batal(params.tugas_id!) };
      },
    },
  ];

  const routes: Route[] = [
    ...umum,
    ...tautan.routes,
    ...mt2SlotRoutes(slots, { ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}), ...(opts.devEndpoints ? { devEndpoints: true } : {}), ...(opts.sleep ? { sleep: opts.sleep } : {}) }),
    ...karakterRoutes(ws, deps),
    ...lokasiRoutes(ws, deps),
    ...proyekRoutes(ws, deps),
    ...produkRoutes(ws, deps),
    ...musikRoutes(ws, deps),
    ...variasiRoutes(ws, deps),
    ...adeganRoutes(ws, deps),
    ...gerakRoutes(ws, deps),
    ...qcRoutes(ws, deps),
    ...gabungRoutes(ws, deps),
    ...putarRoutes(ws, deps),
  ];

  return {
    routes,
    deps,
    slots,
    /** GPT Image for the rest of the app (Beat Spot Ganti Outfit), with its errors in that module's own type. */
    gambar: {
      siap: async (pilih: 'otomatis' | 'gpt_image' | 'nano_9router' = 'gpt_image') =>
        (pilih !== 'nano_9router' && (await slots.rantaiGambar()).length > 0) || (pilih !== 'gpt_image' && (await slots.view('nano_9router')).status === 'tersambung'),
      buat: async (i: ImageEditInput, pilih: 'otomatis' | 'gpt_image' | 'nano_9router' = 'gpt_image') => {
        try {
          return await mesin.buatGambar({ mesin: pilih, prompt: i.prompt, acuan: i.images, ukuran: i.size === '1024x1024' ? '1024x1024' : '1024x1536', ...(i.signal ? { signal: i.signal } : {}) });
        } catch (e) {
          if (e instanceof Mt2MesinError) throw new ImageGenError(e.message, e.kind === 'batal' ? 'lain' : e.kind);
          throw e;
        }
      },
    },
    async stop() {
      await antrean.stopAll();
      await slots.flush();
    },
  };
}
export type Mt2 = Awaited<ReturnType<typeof createMt2>>;
