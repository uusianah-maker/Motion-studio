// Audit Batch Remix 15 Des, keputusan owner 16 Des: pintu bersama "maks 2 kerja berat", Susun kedua ditolak,
// narasi saja, merek ruang kerja ke mesin, daftar potongan tanpa saling menimpa, satu pintu status render.
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { createBebanGate } from '../src/beban.js';
import { createCopilot } from '../src/copilot.js';
import { type EngineConfig, type EngineStatus, StorageService, createProject, initWorkspace } from '../src/core.js';
import { createEngine } from '../src/engine.js';
import { apiRoutes } from '../src/routes.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'fake-engine.mjs');
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

describe('A11: satu penghitung bersama kerja berat', () => {
  it('paling banyak 2 sekaligus, yang lain menunggu giliran, pelepasan ganda diabaikan', async () => {
    const gate = createBebanGate(2);
    const a = await gate.acquire();
    const b = await gate.acquire();
    expect(gate.status()).toEqual({ aktif: 2, menunggu: 0, maks: 2 });
    let c = false;
    const pc = gate.acquire().then((l) => {
      c = true;
      return l;
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(c).toBe(false);
    expect(gate.status().menunggu).toBe(1);
    a();
    a(); // kedua kali tidak menambah slot
    const lc = await pc;
    expect(c).toBe(true);
    expect(gate.status()).toEqual({ aktif: 2, menunggu: 0, maks: 2 });
    const pd = gate.acquire();
    b();
    lc();
    (await pd)();
    expect(gate.status().aktif).toBe(0);
  });
});

async function setup(opts: { gate?: ReturnType<typeof createBebanGate> } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-b16-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const svc = new StorageService(ws);
  const root = path.join(dir, 'engine');
  await fsp.mkdir(path.join(root, 'konten'), { recursive: true });
  await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS', handles: { tiktok: 'aysilla.id' } }, actor: 'user' });
  await svc.createBrand({ kit: { name: 'ALN Store', kode: 'ALN', handles: { tiktok: '@alnstore' } }, actor: 'user' });
  await createProject(ws, { project_id: 'g', name: 'Batch' });
  const config: EngineConfig = { root, command: process.execPath, script: FAKE, timeout_ms: 60_000 };
  const copilot = createCopilot(ws);
  const engine = createEngine(ws, { copilot, config, ...(opts.gate ? { gate: opts.gate } : {}) });
  const app = createApp({ ws, routes: [...apiRoutes({ tmpDir: dir }), ...copilot.routes, ...engine.routes] });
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
  const batchBody = (extra: Record<string, unknown> = {}, batch: Record<string, unknown> = {}) => ({ mode: 'batch', sources: [], preset: 'p', brief: { produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' }, ai: false, batch: { batch: '2026-12-16_b', jumlah: 2, ...batch }, ...extra });
  const until = async (p: string) => {
    for (let i = 0; i < 100; i++) {
      const r = await call(p);
      if (r.json?.job && r.json.job.state !== 'menunggu' && r.json.job.state !== 'berjalan') return r.json;
      await new Promise((x) => setTimeout(x, 100));
    }
    throw new Error('job tidak selesai');
  };
  return { ws, call, engine, batchBody, until, config };
}

describe('Susun Batch: narasi saja, merek ke mesin', () => {
  it('musik/keduanya ditolak; job.json memuat audio_pilihan vo, semua merek, dan tanpa akun sendiri otomatis', async () => {
    const s = await setup();
    expect((await s.call('/api/projects/g/engine/jobs', s.batchBody({ audio_pilihan: 'musik' }))).status).toBe(422);
    expect((await s.call('/api/projects/g/engine/jobs', s.batchBody({ audio_pilihan: 'keduanya' }))).status).toBe(422);
    const r = await s.call('/api/projects/g/engine/jobs', s.batchBody({}, { jumlah: 3, izinkan_musik_tanpa_lisensi: true }));
    expect(r.status).toBe(200);
    const id = r.json.job.job_id as string;
    const job = JSON.parse(await fsp.readFile(path.join(s.ws.root, 'PROJECTS', 'g', '06_ENGINE', id, 'job.json'), 'utf8'));
    expect(job).toMatchObject({ audio_pilihan: 'vo' });
    expect(job).not.toHaveProperty('akun_sendiri');
    expect(job).not.toHaveProperty('izinkan_musik_tanpa_lisensi');
    expect(job.merek_ruang_kerja.map((m: { nama: string }) => m.nama).sort()).toEqual(['ALN Store', 'Aysilla Factory']);
    const done = await s.until(`/api/projects/g/engine/jobs/${id}`);
    expect(done.job.state).toBe('siap');
    expect(done.penolakan).toBeNull();
    const tabel = await s.call(`/api/projects/g/engine/jobs/${id}/batch`);
    expect(tabel.json.batch.varian[0]).toMatchObject({ status_cek: 'lulus', ikut_pilih_semua: true, peringatan: [] });
    expect(tabel.json.batch.varian[2]).toMatchObject({ ikut_pilih_semua: false }); // varian ke-3 pada mesin palsu = UJI (bukan iklan)
  }, 30_000);
});

describe('C4: Susun kedua untuk batch yang sama ditolak', () => {
  it('selama batch itu disiapkan / antre / berjalan; batch lain tetap boleh; boleh lagi setelah selesai', async () => {
    const gate = createBebanGate(1);
    const tahan = await gate.acquire(); // mesin menunggu giliran, jadi job pertama tetap "berjalan"
    const s = await setup({ gate });
    const a = await s.call('/api/projects/g/engine/jobs', s.batchBody());
    expect(a.status).toBe(200);
    const b = await s.call('/api/projects/g/engine/jobs', s.batchBody());
    expect(b.status).toBe(409);
    expect(b.json.error.message).toMatch(/sedang disusun/);
    const lain = await s.call('/api/projects/g/engine/jobs', s.batchBody({}, { batch: '2026-12-16_lain' }));
    expect(lain.status).toBe(200); // antre di belakang (batch berbeda)
    // Dua klik bersamaan untuk batch yang sama: tepat satu yang lolos.
    const [x, y] = await Promise.all([s.call('/api/projects/g/engine/jobs', s.batchBody({}, { batch: 'baru-ganda' })), s.call('/api/projects/g/engine/jobs', s.batchBody({}, { batch: 'baru-ganda' }))]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    tahan();
    for (const j of [a, lain, x.status === 200 ? x : y]) await s.until(`/api/projects/g/engine/jobs/${j.json.job.job_id}`);
    expect((await s.call('/api/projects/g/engine/jobs', s.batchBody())).status).toBe(200);
    await s.engine.stopAll();
  }, 60_000);
});

describe('C7: dibatalkan pemakai', () => {
  it('job yang sedang berjalan lalu dibatalkan berlabel dibatalkan', async () => {
    const gate = createBebanGate(1);
    const tahan = await gate.acquire();
    const s = await setup({ gate });
    const a = await s.call('/api/projects/g/engine/jobs', s.batchBody());
    const id = a.json.job.job_id as string;
    for (let i = 0; i < 50; i++) {
      const j = (await s.call(`/api/projects/g/engine/jobs/${id}`)).json.job as EngineStatus;
      if (j.state === 'berjalan') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect((await s.call(`/api/projects/g/engine/jobs/${id}/cancel`, {})).status).toBe(200);
    tahan();
    const done = await s.until(`/api/projects/g/engine/jobs/${id}`);
    expect(done.job).toMatchObject({ state: 'gagal', alasan: 'Dibatalkan oleh pemakai.', dibatalkan: true });
    await s.engine.stopAll();
  }, 30_000);
});

describe('C5/C8: daftar potongan dikecualikan', () => {
  it('rute menerima tambah/hapus (perubahan saja) dan tetap menerima shots (seluruh daftar)', async () => {
    const s = await setup();
    const url = '/api/engine/batches/b1/kecualikan';
    expect((await s.call(url, { shots: ['A#00', 'B#00'] })).json.kecualikan).toEqual(['A#00', 'B#00']);
    expect((await s.call(url, { tambah: ['C#00'], hapus: ['A#00'] })).json.kecualikan).toEqual(['B#00', 'C#00']);
    expect((await s.call(url, { shots: [], tambah: ['D#00'] })).status).toBe(422);
    expect((await s.call(url, { tambah: ['D#00'], lain: 1 })).status).toBeGreaterThanOrEqual(400);
    expect((await s.call(`/api/engine/batches/b1/thumbs?ids=${'bukan%20id'}`)).status).toBe(422);
  });
});

describe('A11: satu pintu status render semua varian', () => {
  it('mengembalikan daftar kosong untuk proyek tanpa varian', async () => {
    const s = await setup();
    const r = await s.call('/api/projects/g/variants/render-status');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ varian: [], ringkas: { menunggu: 0, berjalan: 0, selesai: 0, gagal: 0, dibatalkan: 0, aktif: 0 } });
  });
});

describe('A11: menunggu jatah bisa dibatalkan', () => {
  it('acquire dengan signal keluar dari antrean tunggu tanpa memegang jatah', async () => {
    const { createBebanGate } = await import('../src/beban.js');
    const g = createBebanGate(1);
    const lepas1 = await g.acquire();
    const ac = new AbortController();
    const tunggu = g.acquire(ac.signal);
    expect(g.status().menunggu).toBe(1);
    ac.abort();
    (await tunggu)();
    expect(g.status()).toMatchObject({ aktif: 1, menunggu: 0 });
    lepas1();
    expect(g.status().aktif).toBe(0);
  });
});
