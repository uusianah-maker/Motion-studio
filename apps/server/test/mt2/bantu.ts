/**
 * Motion Transfer v2 test helper (frozen; shared by the four teams). A temp workspace + state folder,
 * `createMt2` with a FAKE engine (never a paid call), and `panggil` that runs a route handler like
 * the HTTP layer (path params matched with app.ts matchPath, JSON or raw bytes body).
 */
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { matchPath } from '../../src/app.js';
import { type ImageAiStore, openImageAiStore } from '../../src/ai/imageAi.js';
import { type AiStore, openAiStore } from '../../src/ai/store.js';
import { type Workspace, createProject, initWorkspace } from '../../src/core.js';
import { type Mt2, createMt2 } from '../../src/mt2/index.js';
import type { Mt2MesinAi } from '../../src/mt2/kontrak.js';

export const PNG_KECIL = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
export const MP4_KECIL = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.alloc(256, 3)]);

/** Fake engines: count calls, return tiny bytes. Override any member per test. */
export function mesinPalsu(ubah: Partial<Mt2MesinAi> = {}): Mt2MesinAi & { panggilan: string[] } {
  const panggilan: string[] = [];
  return {
    panggilan,
    status: async () => ({ gpt_image: true, nano_9router: false, nano_banana: true, omni: true, motion_control: true, penilai: false, biaya_hari_ini: { terpakai: 0, batas: null, mata_uang: 'IDR' } }),
    harga: async () => ({ per_gambar: { otomatis: 700, gpt_image: 700, nano_9router: 0, nano_banana: 300 }, per_potongan: 2500, per_potongan_mc: 1000, batas_harian: null, catatan_video: null }),
    buatGambar: async (i) => {
      panggilan.push(`gambar:${i.mesin}`);
      return { bytes: PNG_KECIL, mime: 'image/png', model: i.mesin === 'gpt_image' ? 'gpt-image-1' : 'nano-banana-2.1' };
    },
    gerakkan: async () => {
      panggilan.push('gerak');
      return { bytes: MP4_KECIL, model: 'omni-1.2' };
    },
    gerakPersis: async () => {
      panggilan.push('gerak-persis');
      return { bytes: MP4_KECIL, model: 'motion-control' };
    },
    penilai: async () => null,
    ...ubah,
  };
}

/** Answer of a route; a streamed file comes back as { status, headers, bytes }. */
export type Panggil = <T = Record<string, unknown>>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, nama?: string) => Promise<T>;
export interface Mt2Uji {
  dir: string;
  ws: Workspace;
  stateDir: string;
  imageAi: ImageAiStore;
  aiStore: AiStore;
  mt2: Mt2;
  mesin: Mt2MesinAi;
  panggil: Panggil;
  /** Resolves when the MT2 queue is empty. */
  diam: () => Promise<void>;
}

export async function siapkanMt2(opts: { mesin?: Mt2MesinAi; fetchImpl?: typeof fetch; publicOrigin?: string | null } = {}): Promise<Mt2Uji> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-t-'));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  await createProject(ws, { project_id: 'p1', name: 'Uji MT2' });
  const stateDir = path.join(dir, 'state');
  const secret = '44'.repeat(32);
  const imageAi = await openImageAiStore(stateDir, secret);
  const aiStore = await openAiStore(stateDir, secret);
  const mesin = opts.mesin ?? mesinPalsu();
  const mt2 = await createMt2(ws, { stateDir, tmpDir: path.join(dir, 'tmp'), secretKeyEnv: secret, publicOrigin: opts.publicOrigin ?? null, imageAi, aiStore, mesin, sleep: async () => undefined, ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}) });

  /** Run one route: body object = JSON; Buffer = raw upload (x-file-name `nama`). */
  async function panggil<T = Record<string, unknown>>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, nama = 'berkas.png'): Promise<T> {
    const u = new URL(url, 'http://127.0.0.1');
    const hit = mt2.routes.map((r) => ({ r, params: matchPath(r.path, u.pathname) })).find((m) => m.params && m.r.method === method);
    if (!hit) throw new Error(`rute tidak ada: ${method} ${u.pathname}`);
    const raw = body === undefined ? [] : Buffer.isBuffer(body) ? [body] : [Buffer.from(JSON.stringify(body))];
    const headers: Record<string, string> = Buffer.isBuffer(body) ? { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(nama) } : { 'content-type': 'application/json' };
    const req = Object.assign(Readable.from(raw), { headers });
    const sent: { status: number; headers: Record<string, unknown>; chunks: Buffer[] } = { status: 0, headers: {}, chunks: [] };
    const res = Object.assign(
      new (await import('node:stream')).Writable({
        write(c, _e, cb) {
          sent.chunks.push(Buffer.from(c as Buffer));
          cb();
        },
      }),
      {
        headersSent: false,
        writeHead(status: number, h: Record<string, unknown>) {
          sent.status = status;
          sent.headers = h;
          (this as { headersSent: boolean }).headersSent = true;
          return this;
        },
        setHeader() {},
      },
    );
    const out = await hit.r.handle({ req, res, url: u, params: hit.params!, actor: 'user', user: null, role: 'owner', ws, svc: null } as never);
    return (res.headersSent ? { status: sent.status, headers: sent.headers, bytes: Buffer.concat(sent.chunks) } : out) as T;
  }

  return { dir, ws, stateDir, imageAi, aiStore, mt2, mesin, panggil, diam: () => mt2.deps.antrean.diam() };
}
