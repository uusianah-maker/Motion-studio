// Des 2026 (footage follows the VO): owner-only claim tags per shot; the server, not the browser,
// puts them in a Batch Remix job.json as `koreksi_shot`.
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { createCopilot } from '../src/copilot.js';
import { type EngineConfig, StorageService, createProject, initWorkspace } from '../src/core.js';
import { createEngine } from '../src/engine.js';
import type { Role } from '../src/roles.js';
import { apiRoutes } from '../src/routes.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'fake-engine.mjs');
const brief = { produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' };

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function setup() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-tag-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const svc = new StorageService(ws);
  const root = path.join(dir, 'engine');
  await fsp.mkdir(path.join(root, 'konten'), { recursive: true });
  await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' });
  await createProject(ws, { project_id: 'b', name: 'Batch' });
  const config: EngineConfig = { root, command: process.execPath, script: FAKE, timeout_ms: 60_000 };
  const copilot = createCopilot(ws);
  const engine = createEngine(ws, { copilot, config });
  let role: Role = 'owner';
  const app = createApp({ ws, roleOf: () => role, routes: [...apiRoutes({ tmpDir: dir }), ...copilot.routes, ...engine.routes] });
  const port = await app.listen(0);
  cleanup.push(async () => {
    await engine.stopAll();
    await app.close();
  });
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
  return { ws, call, setRole: (r: Role) => (role = r) };
}

describe('owner shot tags API', () => {
  it('owner only; validated; bulk; the stored tags reach job.json as koreksi_shot (browser cannot send them)', async () => {
    const s = await setup();
    const url = '/api/engine/batches/2026-11-13_video-winning/tag';
    // Keputusan owner 16 Des: tanpa tingkatan, semua peran boleh memberi tanda klaim.
    for (const r of ['editor', 'reviewer'] as const) {
      s.setRole(r);
      expect((await s.call(url, { set: { 'IN13#06': ['adem'] } })).status, r).toBe(200);
    }
    s.setRole('owner');
    const one = await s.call(url, { set: { 'IN7#14': ['anti_kusut'], 'IN13#06': [] } });
    expect(one.status).toBe(200);
    expect(one.json.tag['IN7#14']).toMatchObject({ klaim: ['anti_kusut'], sumber: 'owner' });
    const many = await s.call(url, { shots: ['IN9#06', 'IN7#14'], tambah: ['melar'] });
    expect(many.json.tag['IN9#06'].klaim).toEqual(['melar']);
    expect(many.json.tag['IN7#14'].klaim).toEqual(['anti_kusut', 'melar']);
    expect((await s.call(url, { set: { 'IN7#14': ['bahan'] } })).status).toBe(422);
    expect((await s.call(url, { set: { 'IN7#14': ['adem'] }, lain: 1 })).status).toBe(400);
    expect((await s.call('/api/engine/batches/..%2Fx/tag', { set: { 'A#1': ['adem'] } })).status).toBe(404);
    // Exclusions (editors too) keep the owner's tags.
    s.setRole('editor');
    expect((await s.call('/api/engine/batches/2026-11-13_video-winning/kecualikan', { shots: ['IN1#00'] })).status).toBe(200);
    s.setRole('owner');

    const sneaky = await s.call('/api/projects/b/engine/jobs', { mode: 'batch', sources: [], preset: 'p', brief, ai: false, mode_ops: 'u3', batch: { batch: '2026-11-13_video-winning', jumlah: 2, koreksi_shot: { 'IN1#00': { klaim: ['adem'], sumber: 'owner' } } } });
    expect(sneaky.status).toBe(422);
    const b = await s.call('/api/projects/b/engine/jobs', { mode: 'batch', sources: [], preset: 'p', brief, ai: false, mode_ops: 'u3', batch: { batch: '2026-11-13_video-winning', jumlah: 2 } });
    expect(b.status).toBe(200);
    const job = JSON.parse(await fsp.readFile(path.join(s.ws.root, 'PROJECTS', 'b', '06_ENGINE', b.json.job.job_id, 'job.json'), 'utf8'));
    expect(job.kecualikan_shot).toEqual(['IN1#00']);
    expect(job.koreksi_shot).toEqual({
      'IN13#06': { klaim: [], sumber: 'owner' },
      'IN7#14': { klaim: ['anti_kusut', 'melar'], sumber: 'owner' },
      'IN9#06': { klaim: ['melar'], sumber: 'owner' },
    });
    // A batch nobody tagged: no koreksi_shot at all (engine behaviour as before).
    const c = await s.call('/api/projects/b/engine/jobs', { mode: 'batch', sources: [], preset: 'p', brief, ai: false, mode_ops: 'u3', batch: { batch: 'lain', jumlah: 2 } });
    const job2 = JSON.parse(await fsp.readFile(path.join(s.ws.root, 'PROJECTS', 'b', '06_ENGINE', c.json.job.job_id, 'job.json'), 'utf8'));
    expect(job2.koreksi_shot).toBeUndefined();
  }, 60_000);
});
