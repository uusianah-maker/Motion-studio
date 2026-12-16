// Template Batch Remix (17 Des): rute daftar/simpan/hapus/terakhir, semua peran boleh, dan Susun memakai template.
import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { batchTemplateRoutes } from '../src/batchTemplate.js';
import { createCopilot } from '../src/copilot.js';
import { type EngineConfig, StorageService, createProject, initWorkspace } from '../src/core.js';
import { createEngine } from '../src/engine.js';
import { allowedRoles } from '../src/roles.js';
import { apiRoutes } from '../src/routes.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'fake-engine.mjs');
const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function setup() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-bt-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const svc = new StorageService(ws);
  const root = path.join(dir, 'engine');
  await fsp.mkdir(path.join(root, 'konten'), { recursive: true });
  const f = path.join(dir, 'penutup.mp4');
  execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=180x320:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f], { windowsHide: true });
  const im = await svc.importMedia({ sourcePath: f, scope: { kind: 'shared' }, actor: 'user' });
  const outro = { media_id: im.media.media_id, version_id: im.version.version_id };
  const a = (await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS', outro: { ref: outro, detik: 2 } }, actor: 'user' })).result;
  const b = (await svc.createBrand({ kit: { name: 'ALN Store', kode: 'ALN' }, actor: 'user' })).result;
  await createProject(ws, { project_id: 'g', name: 'Batch' });
  const config: EngineConfig = { root, command: process.execPath, script: FAKE, timeout_ms: 60_000 };
  const copilot = createCopilot(ws);
  const engine = createEngine(ws, { copilot, config });
  const app = createApp({ ws, routes: [...apiRoutes({ tmpDir: dir }), ...copilot.routes, ...engine.routes, ...batchTemplateRoutes(ws)] });
  const port = await app.listen(0);
  cleanup.push(() => app.close());
  cleanup.push(() => engine.stopAll());
  const call = (method: string, p: string, body?: unknown) =>
    new Promise<{ status: number; json: ReturnType<typeof JSON.parse> }>((resolve, reject) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const r = http.request(
        { host: HOST, port, path: p, method, headers: { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, ...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}) } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }));
        },
      );
      r.on('error', reject);
      r.end(data);
    });
  return { ws, call, a, b, outro };
}

describe('rute template Batch Remix', () => {
  it('daftar, simpan, terakhir, hapus; per merek; kesalahan berkalimat biasa', async () => {
    const s = await setup();
    const base = `/api/batch-template/${s.a.brand_id}`;
    const g = await s.call('GET', base);
    expect(g.status).toBe(200);
    expect(g.json.daftar.map((d: { nama: string }) => d.nama)).toEqual(['Logo di akhir', 'Logo sepanjang video', 'Polos']);
    expect(g.json.terakhir).toBeNull();

    const p = await s.call('POST', base, { nama: 'Promo 12.12', logo: 'sepanjang_akhir', penutup: s.outro });
    expect(p.status).toBe(200);
    expect(p.json.daftar).toHaveLength(4);
    const id = p.json.id as string;
    expect(p.json.daftar.at(-1)).toMatchObject({ id, nama: 'Promo 12.12', bawaan: false });
    expect((await s.call('GET', `/api/batch-template/${s.b.brand_id}`)).json.daftar).toHaveLength(3);

    const dup = await s.call('POST', base, { nama: 'promo 12.12', logo: 'tidak', penutup: null });
    expect(dup.status).toBe(422);
    expect(dup.json.error.message).toMatch(/sudah dipakai/);
    expect((await s.call('POST', base, { nama: 'x'.repeat(41), logo: 'tidak', penutup: null })).status).toBe(422);
    expect((await s.call('POST', base, { nama: 'A', logo: 'tidak', penutup: null, extra: 1 })).status).toBeGreaterThanOrEqual(400);

    const t = await s.call('POST', `${base}/terakhir`, { id });
    expect(t.status).toBe(200);
    expect(t.json.terakhir).toBe(id);
    expect((await s.call('POST', `${base}/terakhir`, { id: 't-gaib' })).status).toBe(404);

    expect((await s.call('DELETE', `${base}/bawaan-polos`)).status).toBe(422);
    const d = await s.call('DELETE', `${base}/${id}`);
    expect(d.status).toBe(200);
    expect(d.json.daftar).toHaveLength(3);
    expect(d.json.terakhir).toBeNull();
    expect((await s.call('DELETE', `${base}/${id}`)).status).toBe(404);
    expect((await s.call('GET', '/api/batch-template/b-gaib')).status).toBe(404);
  }, 60_000);

  it('semua peran boleh membuat dan menghapus (tanpa tingkatan)', () => {
    for (const [m, p] of [['GET', '/api/batch-template/:brand_id'], ['POST', '/api/batch-template/:brand_id'], ['POST', '/api/batch-template/:brand_id/terakhir'], ['DELETE', '/api/batch-template/:brand_id/:id']] as const)
      expect(allowedRoles(m, p), `${m} ${p}`).toEqual(['owner', 'editor', 'reviewer']);
  });

  it('Susun dengan template: salinan Brand Kit job mengikuti; tanpa template tidak berubah', async () => {
    const s = await setup();
    const body = (extra: Record<string, unknown> = {}) => ({ mode: 'batch', sources: [], preset: 'standar', brief: { produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' }, ai: false, batch: { batch: '2026-12-17_b', jumlah: 2, tujuan: 'konversi' }, ...extra });
    const lama = await s.call('POST', '/api/projects/g/engine/jobs', body());
    expect(lama.status).toBe(200);
    const dirOf = (id: string) => path.join(s.ws.root, 'PROJECTS', 'g', '06_ENGINE', id);
    await expect(fsp.stat(path.join(dirOf(lama.json.job.job_id), 'template.json'))).rejects.toBeTruthy();
    // job pertama harus selesai dulu (batch yang sama tidak boleh disusun dua kali sekaligus)
    for (let i = 0; i < 100; i++) {
      const r = await s.call('GET', `/api/projects/g/engine/jobs/${lama.json.job.job_id}`);
      if (r.json.job.state !== 'menunggu' && r.json.job.state !== 'berjalan') break;
      await new Promise((x) => setTimeout(x, 100));
    }
    const r = await s.call('POST', '/api/projects/g/engine/jobs', body({ template: { nama: 'Polos', logo: 'tidak', penutup: null } }));
    expect(r.status).toBe(200);
    const kit = JSON.parse(await fsp.readFile(path.join(dirOf(r.json.job.job_id), 'brand_kit.json'), 'utf8'));
    expect(kit.preset.standar.penutup.end_card).toBe(false);
    expect(kit.visual.penutup.aset).toBeNull();
    const t = JSON.parse(await fsp.readFile(path.join(dirOf(r.json.job.job_id), 'template.json'), 'utf8'));
    expect(t.template).toEqual({ nama: 'Polos', logo: 'tidak', penutup: null });
    // Bukan Batch: template ditolak.
    const gen = await s.call('POST', '/api/projects/g/engine/jobs', { mode: 'generate', sources: [], preset: 'p', brief: { produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' }, ai: false, template: { logo: 'tidak', penutup: null } });
    expect(gen.status).toBe(422);
  }, 60_000);
});
