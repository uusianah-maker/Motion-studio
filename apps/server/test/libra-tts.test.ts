// §38 (DRAF) Libra as a reader of VO Gen, against the fake engine: the job the app sends, the result it reads back.
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { createCopilot } from '../src/copilot.js';
import { type EngineConfig, StorageService, createProject, initWorkspace, readBrandFor } from '../src/core.js';
const readBrand = readBrandFor;
import { engineRoutes } from '../src/engine.js';
import { apiRoutes } from '../src/routes.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'fake-engine.mjs');
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function setup() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-r34-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const svc = new StorageService(ws);
  const root = path.join(dir, 'engine');
  await fsp.mkdir(root, { recursive: true });
  const brand = (await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS', pelafalan: [{ tulisan: 'Aysilla', ucapan: 'Ay-si-la' }] }, actor: 'user' })).result;
  await createProject(ws, { project_id: 'vo', name: 'Suara' });
  await svc.updateProjectMeta({ project_id: 'vo', expected_revision: 0, brand_id: brand.brand_id, actor: 'user' });
  const config: EngineConfig = { root, command: process.execPath, script: FAKE, timeout_ms: 60_000 };
  const copilot = createCopilot(ws);
  const app = createApp({ ws, routes: [...apiRoutes({ tmpDir: dir }), ...copilot.routes, ...engineRoutes(ws, { copilot, config })] });
  const port = await app.listen(0);
  cleanup.push(() => app.close());
  const call = (p: string, body?: unknown) =>
    new Promise<{ status: number; json: ReturnType<typeof JSON.parse> }>((resolve, reject) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const r = http.request(
        { host: HOST, port, path: p, method: data ? 'POST' : 'GET', headers: { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, ...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}) } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }));
        },
      );
      r.on('error', reject);
      r.end(data);
    });
  return { ws, call, brand_id: brand.brand_id };
}

const tunggu = async (s: Awaited<ReturnType<typeof setup>>, id: string) => {
  for (let i = 0; i < 150; i++) {
    const st = (await s.call(`/api/projects/vo/engine/jobs/${id}`)).json.job.state;
    if (st !== 'menunggu' && st !== 'berjalan') return st as string;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  throw new Error('job tidak selesai');
};
const jobJson = async (s: Awaited<ReturnType<typeof setup>>, id: string) => JSON.parse(await fsp.readFile(path.join(s.ws.root, 'PROJECTS', 'vo', '06_ENGINE', id, 'job.json'), 'utf8'));
const buat = async (s: Awaited<ReturnType<typeof setup>>, tts: Record<string, unknown>) => {
  const r = await s.call('/api/projects/vo/engine/jobs', { mode: 'tts', tts });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const id = r.json.job.job_id as string;
  const st = await tunggu(s, id);
  expect(st).toBe('siap');
  return id;
};

describe('§38 Libra VO Gen (API)', () => {
  it('the engine lists Libra as a ready reader with styles', async () => {
    const s = await setup();
    const v = await s.call('/api/engine/suara');
    expect(v.json.model).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'libra', siap: true, gaya: true }), expect.objectContaining({ id: 'andika', siap: true })]));
  });

  it('Libra voice as it is: job sent as the contract says, result read back with model, style and estimated word times', async () => {
    const s = await setup();
    const id = await buat(s, { teks: 'Halo kak, ini Aysilla. Cek keranjang kuning sekarang.', model: 'libra', gaya: 'excited', libra_suara: 'sofia', tempo: 'cepat', kecepatan: 1, jeda_ms: 300 });
    const job = await jobJson(s, id);
    expect(job.tts).toEqual({ kalimat: ['Halo kak, ini Aysilla.', 'Cek keranjang kuning sekarang.'], suara: 'bawaan', kecepatan: 1, jeda_ms: 300, model: 'libra', gaya: 'excited', tempo: 'cepat', libra_suara: 'sofia' });
    const r = (await s.call(`/api/projects/vo/engine/jobs/${id}/tts`)).json.tts;
    expect(r).toMatchObject({ model: 'libra', gaya: 'excited', suara: 'libra:sofia', kata_perkiraan: true });
    expect(r.kalimat).toHaveLength(2);
    expect(r.kalimat[0].kata.length).toBeGreaterThan(0);
    expect(r.gabungan).not.toBeNull();
    // joins the brand's library like every VO
    expect((await readBrand(s.ws, s.brand_id)).aset.filter((a) => a.jenis === 'vo')).toHaveLength(1);
  });

  it('pace slow / normal / fast reaches the engine and changes the length', async () => {
    const s = await setup();
    const panjang: Record<string, number> = {};
    for (const tempo of ['pelan', undefined, 'cepat'] as const) {
      const id = await buat(s, { teks: 'Satu dua tiga empat lima enam tujuh delapan.', model: 'libra', ...(tempo ? { tempo } : {}) });
      expect(((await jobJson(s, id)).tts as { tempo?: string }).tempo).toBe(tempo);
      panjang[tempo ?? 'biasa'] = (await s.call(`/api/projects/vo/engine/jobs/${id}/tts`)).json.tts.total_durasi;
    }
    expect(panjang.pelan).toBeGreaterThan(panjang.biasa!);
    expect(panjang.biasa).toBeGreaterThan(panjang.cepat!);
  });

  it('turned into a trained voice: the profile goes in job.tts.suara', async () => {
    const s = await setup();
    const id = await buat(s, { teks: 'Halo kak.', model: 'libra', suara: 'grace:Suara Grace', gaya: 'warm' });
    expect((await jobJson(s, id)).tts).toMatchObject({ model: 'libra', suara: 'grace:Suara Grace', libra_suara: 'nina', gaya: 'warm' });
    expect((await s.call(`/api/projects/vo/engine/jobs/${id}/tts`)).json.tts).toMatchObject({ model: 'libra', suara: 'grace:Suara Grace' });
  });

  it('wrong choices are refused before anything starts (422)', async () => {
    const s = await setup();
    for (const tts of [
      { teks: 'a', model: 'libra', gaya: 'jualan' },
      { teks: 'a', model: 'libra', tempo: 'sedang' },
      { teks: 'a', model: 'libra', libra_suara: 'budi' },
      { teks: 'a', model: 'libra', suara: 'windows:Andika' },
      { teks: 'a', model: 'chatterbox', suara: 'grace:x', gaya: 'warm' },
      { kalimat: Array.from({ length: 26 }, () => 'a.'), model: 'libra' },
    ]) expect((await s.call('/api/projects/vo/engine/jobs', { mode: 'tts', tts })).status, JSON.stringify(tts)).toBe(422);
  });

  it('a redone sentence keeps every Libra choice (same job fields + a new seed, one sentence)', async () => {
    const s = await setup();
    const dasar = { model: 'libra', gaya: 'whispering', libra_suara: 'omar', tempo: 'pelan', suara: 'bawaan', kecepatan: 1, jeda_ms: 300 };
    const id = await buat(s, { ...dasar, kalimat: ['Satu kalimat saja.'], bagian: true, seed: 123 });
    expect((await jobJson(s, id)).tts).toMatchObject({ ...dasar, kalimat: ['Satu kalimat saja.'], bagian: true, seed: 123 });
    expect((await s.call(`/api/projects/vo/engine/jobs/${id}/tts`)).json.tts.kalimat).toHaveLength(1);
  });

  it('a long story: two parts of Libra joined into one take of 30 sentences', async () => {
    const s = await setup();
    const semua = Array.from({ length: 30 }, (_, i) => `Kalimat ke ${i + 1} ya.`);
    const ids: string[] = [];
    for (const bag of [semua.slice(0, 25), semua.slice(25)]) ids.push(await buat(s, { kalimat: bag, model: 'libra', gaya: 'documentary', bagian: true }));
    const g = await s.call('/api/projects/vo/engine/tts-gabung', { job_ids: ids });
    expect(g.status, JSON.stringify(g.json)).toBe(200);
    expect(g.json.tts.kalimat).toHaveLength(30);
    expect(g.json.tts.model).toBe('libra');
  });
});
