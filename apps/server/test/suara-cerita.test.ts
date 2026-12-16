// §36: a long story made in several tts jobs, joined into one take.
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
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-suara-cerita-'));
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

describe('§36 long story (API)', () => {
  it('parts are not added to the library one by one; joined they become one take with every sentence', async () => {
    const s = await setup();
    const jalan = async (kalimat: string[]) => {
      const start = await s.call('/api/projects/vo/engine/jobs', { mode: 'tts', tts: { kalimat, suara: 'windows:Andika', jeda_ms: 300, bagian: true } });
      expect(start.status, JSON.stringify(start.json)).toBe(200);
      const id = start.json.job.job_id as string;
      for (let i = 0; i < 200; i++) {
        const st = (await s.call(`/api/projects/vo/engine/jobs/${id}`)).json.job.state;
        if (st !== 'menunggu' && st !== 'berjalan') break;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      return { id, tts: (await s.call(`/api/projects/vo/engine/jobs/${id}/tts`)).json.tts };
    };
    const a = await jalan(['Halo kak.', 'Ini celana baru.']);
    const b = await jalan(['Cek keranjang kuning.']);
    expect(a.tts.aset_id).toBeNull();
    expect((await readBrand(s.ws, s.brand_id)).aset.filter((x) => x.jenis === 'vo')).toHaveLength(0);

    const g = await s.call('/api/projects/vo/engine/tts-gabung', { job_ids: [a.id, b.id] });
    expect(g.status, JSON.stringify(g.json)).toBe(200);
    const v = g.json.tts;
    expect(v.kalimat.map((k: { no: number; teks: string }) => [k.no, k.teks])).toEqual([[1, 'Halo kak.'], [2, 'Ini celana baru.'], [3, 'Cek keranjang kuning.']]);
    expect(v.total_durasi).toBeCloseTo(a.tts.total_durasi + b.tts.total_durasi + 0.3, 2);
    expect(v.kalimat[2].mulai).toBeCloseTo(a.tts.total_durasi + 0.3, 2);
    const vo = (await s.call(`/api/vo/${v.gabungan.version_id}`)).json.vo;
    expect(vo.kalimat).toHaveLength(3);
    const media = (await s.call('/api/media?scope=all')).json.media as { display_name: string; versions?: unknown }[];
    expect(media.filter((m) => m.display_name.startsWith('VO lengkap'))).toHaveLength(1);
    expect((await readBrand(s.ws, s.brand_id)).aset.filter((x) => x.jenis === 'vo').map((x) => x.id)).toEqual([v.aset_id]);
    // Asking again gives the same take (no second import).
    expect((await s.call('/api/projects/vo/engine/tts-gabung', { job_ids: [a.id, b.id] })).json.tts.gabungan).toEqual(v.gabungan);
    expect((await readBrand(s.ws, s.brand_id)).aset.filter((x) => x.jenis === 'vo')).toHaveLength(1);
    for (const bad of [[a.id], [a.id, a.id], [a.id, '../x'], 'x']) expect((await s.call('/api/projects/vo/engine/tts-gabung', { job_ids: bad })).status, JSON.stringify(bad)).toBe(422);
  }, 90_000);
});
