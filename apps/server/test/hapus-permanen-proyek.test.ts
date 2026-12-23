import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { buildIndex } from '../../../packages/core/dist/storage/deps.js';
import { withFsRetry } from '../../../packages/core/dist/storage/jsonStore.js';
import { initWorkspace } from '../src/core.js';
import { allowedRoles } from '../src/roles.js';
import { createProxyQueue } from '../src/proxy.js';
import { apiRoutes } from '../src/routes.js';
import { createStreamSigner } from '../src/stream.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});
const ada = (p: string) => fsp.stat(p).then(() => true, () => false);
const FRASA = 'HAPUS PERMANEN';

async function setup() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-purgep-'));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const mesin = path.join(dir, 'mesin');
  const app = createApp({ ws, routes: apiRoutes({ tmpDir: dir }, createStreamSigner(), undefined, createProxyQueue(), () => false, mesin) });
  const port = await app.listen(0);
  cleanup.push(async () => {
    await app.close();
    const walk = async (d: string): Promise<void> => {
      for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) await walk(p);
        else await fsp.chmod(p, 0o666).catch(() => undefined);
      }
    };
    await walk(dir);
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const call = (method: string, p: string, body?: unknown, bytes?: Buffer) =>
    new Promise<{ status: number; body: ReturnType<typeof JSON.parse> }>((resolve, reject) => {
      const payload = bytes ?? (body !== undefined ? Buffer.from(JSON.stringify(body)) : undefined);
      const headers: Record<string, string> = { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}` };
      if (payload) {
        headers['content-type'] = bytes ? 'application/octet-stream' : 'application/json';
        headers['content-length'] = String(payload.length);
      }
      const r = http.request({ host: HOST, port, method, path: p, headers }, (res) => {
        const c: Buffer[] = [];
        res.on('data', (x: Buffer) => c.push(x));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(c).toString('utf8') || '{}') }));
      });
      r.on('error', reject);
      r.end(payload);
    });
  const buat = async (id: string) => {
    expect((await call('POST', '/api/projects', { name: `Proyek ${id}`, project_id: id })).status).toBeLessThan(300);
  };
  const unggah = async (scope: string) => {
    const up = await call('POST', `/api/media/import?scope=${scope === 'shared' ? 'shared' : `project&project_id=${scope}`}`, undefined, Buffer.from(`isi-${Math.random()}`));
    expect(up.status).toBeLessThan(300);
    return { media_id: up.body.media_id as string, version_id: up.body.version.version_id as string };
  };
  const klip = (id: string, media: unknown) => call('POST', `/api/projects/${id}/edit`, { expected_revision: 0, ops: [{ op: 'add_clip', track_kind: 'video', media, start_ms: 0, duration_ms: 1000 }] });
  const keTrash = async (id: string) => {
    const rev = (await call('GET', `/api/projects/${id}`)).body.project.revision as number;
    expect((await call('POST', `/api/projects/${id}/hapus`, { expected_revision: rev })).status).toBe(200);
  };
  const job = async (id: string, nama: string, isi: Record<string, unknown>, state = 'siap') => {
    const d = path.join(ws.root, 'PROJECTS', id, '06_ENGINE', nama);
    await fsp.mkdir(d, { recursive: true });
    await fsp.writeFile(path.join(d, 'job.json'), JSON.stringify(isi));
    await fsp.writeFile(path.join(d, 'status.json'), JSON.stringify({ state }));
  };
  const bahan = async (batch: string) => {
    for (const s of ['1-upload', '2-dipisah']) {
      await fsp.mkdir(path.join(mesin, 'konten', s, batch), { recursive: true });
      await fsp.writeFile(path.join(mesin, 'konten', s, batch, 'a.mp4'), 'xxxx');
    }
  };
  const purge = (ids: string[], frasa = FRASA) => call('POST', '/api/purge/projects', { project_ids: ids, typed_phrase: frasa });
  const registry = async () => JSON.parse(await fsp.readFile(path.join(ws.root, '.motionstudio', 'registry.json'), 'utf8')) as { media: Record<string, unknown>; versions: Record<string, unknown> };
  return { ws, mesin, call, buat, unggah, klip, keTrash, job, bahan, purge, registry, folder: (id: string) => path.join(ws.root, 'PROJECTS', id) };
}

describe('Hapus permanen proyek (owner 23 Des)', () => {
  it('menghapus folder dan media milik proyek; media bersama dan proyek lain utuh', async () => {
    const s = await setup();
    await s.buat('p');
    await s.buat('q');
    const milik = await s.unggah('p');
    const bersama = await s.unggah('shared');
    expect((await s.klip('p', milik)).status).toBe(200);
    expect((await s.klip('q', bersama)).status).toBe(200);

    // Belum di Trash: ditolak. Frasa salah: ditolak. Dua-duanya tanpa perubahan.
    expect((await s.purge(['p'])).body.result).toMatchObject({ dihapus: [], ditolak: [{ project_id: 'p' }] });
    await s.keTrash('p');
    expect((await s.purge(['p'], 'hapus')).status).toBe(403);
    expect(await ada(s.folder('p'))).toBe(true);

    expect((await s.call('GET', '/api/trash/projects')).body.projects[0].ukuran).toBeGreaterThan(0);
    const r = await s.purge(['p']);
    expect(r.body.result).toMatchObject({ dihapus: ['p'], ditolak: [] });
    expect(r.body.result.freed_bytes).toBeGreaterThan(0);
    expect(await ada(s.folder('p'))).toBe(false);
    expect(await ada(path.join(s.ws.root, '.trash', '_proyek', 'p'))).toBe(false);
    const reg = await s.registry();
    expect(reg.media[milik.media_id]).toBeUndefined();
    expect(reg.media[bersama.media_id]).toBeDefined();
    expect((await buildIndex(s.ws)).ok).toBe(true);
    expect((await s.call('GET', '/api/projects/q')).status).toBe(200);
    expect((await s.call('GET', '/api/trash/projects')).body.projects).toEqual([]);
  });

  it('video yang masih dipakai proyek lain tidak dihapus; kalau dua-duanya di Trash boleh sekaligus', async () => {
    const s = await setup();
    await s.buat('p');
    await s.buat('q');
    const milik = await s.unggah('p');
    expect((await s.klip('q', milik)).status).toBe(200);
    await s.keTrash('p');
    const r = await s.purge(['p']);
    expect(r.body.result.dihapus).toEqual([]);
    expect(r.body.result.ditolak[0].alasan).toContain('Proyek q');
    expect(await ada(s.folder('p'))).toBe(true);
    await s.keTrash('q');
    expect((await s.purge(['p', 'q'])).body.result.dihapus.sort()).toEqual(['p', 'q']);
    expect((await buildIndex(s.ws)).ok).toBe(true);
  });

  it('bahan mesin ikut terhapus hanya kalau tidak ada proyek lain yang memakainya; pekerjaan berjalan menahan', async () => {
    const s = await setup();
    for (const id of ['p', 'q', 'r']) await s.buat(id);
    await s.bahan('b-satu');
    await s.bahan('b-dua');
    await s.job('p', 'J1', { mode: 'pisah', batch: 'b-satu' });
    await s.job('p', 'J2', { mode: 'pisah', batch: 'b-dua' });
    await s.job('q', 'J1', { mode: 'batch', batch: 'b-lain', vo_batch: 'b-dua' });
    await s.job('r', 'J1', { mode: 'batch', batch: 'b-satu' }, 'berjalan');
    await s.keTrash('r');
    expect((await s.purge(['r'])).body.result.ditolak[0].alasan).toContain('berjalan');
    await s.job('r', 'J1', { mode: 'batch', batch: 'b-satu' });
    await s.keTrash('p');
    expect((await s.purge(['p', 'r'])).body.result).toMatchObject({ bahan_dihapus: ['b-satu'] });
    expect(await ada(path.join(s.mesin, 'konten', '1-upload', 'b-satu'))).toBe(false);
    expect(await ada(path.join(s.mesin, 'konten', '2-dipisah', 'b-satu'))).toBe(false);
    expect(await ada(path.join(s.mesin, 'konten', '1-upload', 'b-dua', 'a.mp4'))).toBe(true);
  });

  it('sisa penghapusan yang terputus dibereskan pada penghapusan berikutnya', async () => {
    const s = await setup();
    await s.buat('p');
    await s.buat('q');
    const milik = await s.unggah('p');
    await fsp.mkdir(path.join(s.ws.root, '.trash', '_proyek'), { recursive: true });
    await withFsRetry(() => fsp.rename(s.folder('p'), path.join(s.ws.root, '.trash', '_proyek', 'p')));
    await s.keTrash('q');
    expect((await s.purge(['q'])).body.result.dihapus).toEqual(['q']);
    expect(await ada(path.join(s.ws.root, '.trash', '_proyek', 'p'))).toBe(false);
    expect((await s.registry()).media[milik.media_id]).toBeUndefined();
  });

  it('semua anggota tim boleh mengosongkan proyek di Trash; hapus file media satuan tetap milik owner', () => {
    expect(allowedRoles('POST', '/api/purge/projects')).toEqual(['owner', 'editor', 'reviewer']);
    expect(allowedRoles('POST', '/api/purge/execute')).toEqual(['owner']);
  });
});
