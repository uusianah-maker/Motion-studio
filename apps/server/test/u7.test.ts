import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { StorageService, createProject, initWorkspace, type EngineConfig } from '../src/core.js';
import { createCopilot } from '../src/copilot.js';
import { createEngine } from '../src/engine.js';
import { reviewRoutes } from '../src/review.js';
import { type Role, allowedRoles, parseRoleLists, roleResolver } from '../src/roles.js';
import { apiRoutes } from '../src/routes.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function setup(role: Role) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-u7-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  await createProject(ws, { project_id: 'p', name: 'Promo' });
  await new StorageService(ws).editTimeline({ project_id: 'p', expected_revision: 0, actor: 'user', ops: [{ op: 'add_clip', track_kind: 'text', text: 'Halo', start_ms: 0, duration_ms: 1000 }] });
  const varianId = (await new StorageService(ws).createVariants({ master_id: 'p', briefs: [{ label: 'V1', hook: 'Hook B' }], actor: 'user' })).result[0]!.project_id;
  const app = createApp({ ws, roleOf: () => role, routes: [...apiRoutes({ tmpDir: dir }), ...reviewRoutes(ws)] });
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
  return { call, varianId };
}

describe('U7 roles enforced on the server', () => {
  it('rule table: owner admin, editors edit, approvers approve, everyone reads and comments', () => {
    const can = (m: string, p: string) => allowedRoles(m, p).join(',');
    expect(can('GET', '/api/projects/:project_id')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/projects/:project_id/edit')).toBe('owner,editor');
    expect(can('POST', '/api/projects/:project_id/render')).toBe('owner,editor,reviewer'); // Batch Remix tanpa tingkatan (16 Des)
    expect(can('POST', '/api/projects/:project_id/engine/jobs')).toBe('owner,editor,reviewer'); // handler menolak Reviewer selain mode batch
    expect(can('POST', '/api/render/jobs/:job_id/cancel')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/projects/:project_id/variants/render')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/projects/:project_id/engine/jobs/:job_id/cancel')).toBe('owner,editor,reviewer'); // handler menolak Reviewer selain job batch
    expect(can('POST', '/api/engine/batches/:batch/kecualikan')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/brands/:brand_id')).toBe('owner');
    expect(can('POST', '/api/brand')).toBe('owner');
    expect(can('DELETE', '/api/ai/providers/:connection_id')).toBe('owner');
    expect(can('POST', '/api/purge/execute')).toBe('owner');
    expect(can('GET', '/api/ai/usage')).toBe('owner'); // AI spending + prompt log: owner only
    expect(can('GET', '/api/ai/log')).toBe('owner');
    expect(can('GET', '/api/ai/providers')).toBe('owner,editor,reviewer'); // Copilot reads the mode
    expect(can('GET', '/api/ai/gambar')).toBe('owner'); // R12a: AI gambar settings, reading too
    expect(can('POST', '/api/ai/gambar/key')).toBe('owner');
    expect(can('POST', '/api/projects/:project_id/comments')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/projects/:project_id/review')).toBe('owner,reviewer');
    expect(can('POST', '/api/projects/:project_id/variant-approval')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/projects/:project_id/engine/jobs/:job_id/batch/decide')).toBe('owner,editor,reviewer');
    // Audit 14 Nov: opening an engine plan imports the engine's media (a write) — not for reviewers.
    expect(can('POST', '/api/projects/:project_id/engine/jobs/:job_id/plan')).toBe('owner,editor');
    expect(can('POST', '/api/projects/:project_id/engine/jobs')).toBe('owner,editor,reviewer'); // handler menolak Reviewer selain mode batch
  });

  it('role lists from env: must be allowed emails, one role each, at least one owner; unlisted = reviewer', () => {
    const allowed = ['o@x.com', 'e@x.com', 'r@x.com', 'n@x.com'];
    expect(parseRoleLists({}, allowed)).toBeNull();
    const lists = parseRoleLists({ MOTION_OWNER_EMAILS: 'O@x.com', MOTION_EDITOR_EMAILS: 'e@x.com', MOTION_REVIEWER_EMAILS: 'r@x.com' }, allowed);
    const of = roleResolver(lists);
    const u = (email: string) => ({ sub: '1', email, name: email });
    expect([of(u('o@x.com')), of(u('E@x.com')), of(u('r@x.com')), of(u('n@x.com')), of(null)]).toEqual(['owner', 'editor', 'reviewer', 'reviewer', 'owner']);
    expect(roleResolver(null)(u('n@x.com'))).toBe('owner'); // no lists = everyone owner (before U7)
    expect(() => parseRoleLists({ MOTION_OWNER_EMAILS: 'x@y.com' }, allowed)).toThrow(/ALLOWED/);
    expect(() => parseRoleLists({ MOTION_OWNER_EMAILS: 'o@x.com', MOTION_EDITOR_EMAILS: 'o@x.com' }, allowed)).toThrow(/satu peran/);
    expect(() => parseRoleLists({ MOTION_EDITOR_EMAILS: 'e@x.com' }, allowed)).toThrow(/owner/);
  });

  it('reviewer: reads + comments + Lulus, cannot edit; editor: edits + comments, cannot approve or change the Brand Kit', async () => {
    const rev = await setup('reviewer');
    expect((await rev.call('/api/session')).json.role).toBe('reviewer');
    expect((await rev.call('/api/projects/p')).status).toBe(200);
    const edit = await rev.call('/api/projects/p/edit', { expected_revision: 1, ops: [{ op: 'set_canvas', ratio: '1:1' }] });
    expect(edit.status).toBe(403);
    expect(edit.json.error.message).toContain('Reviewer');
    expect((await rev.call('/api/brands', { kit: { name: 'X' } })).status).toBe(403);
    const c = await rev.call('/api/projects/p/comments', { at_ms: 500, text: 'Bagus' });
    expect(c.status).toBe(200);
    expect(c.json.comment.author).toEqual({ email: null, name: 'Pemilik (PC ini)' });
    expect((await rev.call(`/api/projects/p/comments/${c.json.comment.comment_id}/resolve`, { resolved: true })).status).toBe(200);
    const pass = await rev.call('/api/projects/p/review', { expected_revision: 1, status: 'lulus' });
    expect(pass.status).toBe(200);
    expect(pass.json.state).toBe('lulus');
    expect((await rev.call('/api/projects/p/review')).json.review.state).toBe('lulus');

    const ed = await setup('editor');
    expect((await ed.call('/api/projects/p/edit', { expected_revision: 1, ops: [{ op: 'set_canvas', ratio: '1:1' }] })).status).toBe(200);
    expect((await ed.call('/api/projects/p/comments', { at_ms: 0, text: 'sudah' })).status).toBe(200);
    expect((await ed.call('/api/projects/p/review', { expected_revision: 2, status: 'lulus' })).status).toBe(403);
    expect((await ed.call('/api/brands', { kit: { name: 'X' } })).status).toBe(403);
    expect((await ed.call('/api/purge/prepare', { version_ids: [] })).status).toBe(403);
    expect((await ed.call('/api/projects/p/comments/cm_zz/resolve', { resolved: true })).status).toBe(404);
  });
});

describe('Reviewer: jalur halaman Batch (buat proyek, isi merek)', () => {
  it('boleh membuat proyek batch dan mengisi merek; tidak boleh proyek fitur lain atau ubah nama', async () => {
    const rev = await setup('reviewer');
    expect((await rev.call('/api/projects', { name: 'Biasa' })).status).toBe(403);
    expect((await rev.call('/api/projects', { name: 'Edit', fitur: 'editor' })).status).toBe(403);
    const mk = await rev.call('/api/projects', { name: 'Batch x', fitur: 'batch' });
    expect(mk.status).toBe(200);
    const id = mk.json.project.project_id as string;
    const full = (await rev.call(`/api/projects/${id}`)).json.project;
    expect((await rev.call(`/api/projects/${id}/meta`, { expected_revision: full.revision, name: 'Ganti' })).status).toBe(403);
    expect((await rev.call('/api/projects/p/meta', { expected_revision: 1, brand_id: null })).status).toBe(403); // proyek bukan batch
    expect((await rev.call(`/api/projects/${id}/meta`, { expected_revision: full.revision, brand_id: null })).status).not.toBe(403);
  });
});

describe('Reviewer: riwayat batch (Sembunyikan / Hapus / Pulihkan) dan tanda klaim', () => {
  it('boleh untuk proyek batch, tetap 403 untuk proyek fitur lain atau ganti nama', async () => {
    const rev = await setup('reviewer');
    const can = (m: string, p: string) => allowedRoles(m, p).join(',');
    expect(can('POST', '/api/projects/:project_id/hapus')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/trash/projects/:project_id/restore')).toBe('owner,editor,reviewer');
    expect(can('POST', '/api/engine/batches/:batch/tag')).toBe('owner,editor,reviewer');
    const mk = await rev.call('/api/projects', { name: 'Batch lama', fitur: 'batch' });
    const id = mk.json.project.project_id as string;
    let rv = (await rev.call(`/api/projects/${id}`)).json.project.revision as number;
    const sembunyi = await rev.call(`/api/projects/${id}/meta`, { expected_revision: rv, status: 'archived' });
    expect(sembunyi.status).toBe(200);
    rv = sembunyi.json.project.revision;
    expect((await rev.call(`/api/projects/${id}/meta`, { expected_revision: rv, status: 'lulus' })).status).toBe(403);
    expect((await rev.call(`/api/projects/${id}/meta`, { expected_revision: rv, status: 'active' })).status).toBe(200);
    rv = (await rev.call(`/api/projects/${id}`)).json.project.revision;
    // Proyek bukan batch: tetap ditolak.
    expect((await rev.call('/api/projects/p/meta', { expected_revision: 1, status: 'archived' })).status).toBe(403);
    expect((await rev.call('/api/projects/p/hapus', { expected_revision: 1 })).status).toBe(403);
    expect((await rev.call('/api/trash/projects/p/restore', {})).status).toBe(403);
    const hapus = await rev.call(`/api/projects/${id}/hapus`, { expected_revision: rv });
    expect(hapus.status).toBe(200);
    expect((await rev.call(`/api/trash/projects/${id}/restore`, {})).status).toBe(200);
  });
});

describe('Susun (mesin) tanpa tingkatan untuk Batch Remix', () => {
  it('Reviewer boleh Susun mode batch (termasuk hak pakai jelas), tetap 403 untuk mode lain', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-u7b-'));
    cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
    const ws = await initWorkspace(path.join(dir, 'ws'));
    await createProject(ws, { project_id: 'p', name: 'Promo' });
    const config: EngineConfig = { root: path.join(dir, 'engine'), command: process.execPath, script: 'x', timeout_ms: 1000 };
    const engine = createEngine(ws, { copilot: createCopilot(ws), config });
    const app = createApp({ ws, roleOf: () => 'reviewer', routes: [...apiRoutes({ tmpDir: dir }), ...engine.routes] });
    const port = await app.listen(0);
    cleanup.push(() => app.close());
    const postTo = (pth: string, body: unknown) =>
      new Promise<{ status: number; json: ReturnType<typeof JSON.parse> }>((resolve, reject) => {
        const data = Buffer.from(JSON.stringify(body));
        const r = http.request({ host: HOST, port, path: pth, method: 'POST', headers: { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, 'content-type': 'application/json', 'content-length': String(data.length) } }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }));
        });
        r.on('error', reject);
        r.end(data);
      });
    const post = (body: unknown) => postTo('/api/projects/p/engine/jobs', body);
    const gen = await post({ mode: 'generate' });
    expect(gen.status).toBe(403);
    expect(gen.json.error.message).toContain('Reviewer');
    expect((await post({ mode: 'pisah', pisah: {} })).status).toBe(403);
    const batch = await post({ mode: 'batch', batch: { batch: 'b1', jumlah: 1, tujuan: 'x', hak_pakai_jelas: true } });
    expect(batch.status).toBe(403); // proyek 'p' bukan fitur batch: Reviewer tetap ditolak
    // Jalur lengkap seperti halaman Batch: buat proyek batch, isi merek, lalu Susun.
    const mk = await postTo('/api/projects', { name: 'Batch penuh', fitur: 'batch' });
    expect(mk.status).toBe(200);
    const id = mk.json.project.project_id as string;
    const meta = await postTo(`/api/projects/${id}/meta`, { expected_revision: mk.json.project.revision, brand_id: null });
    expect(meta.status).not.toBe(403);
    const susun = await postTo(`/api/projects/${id}/engine/jobs`, { mode: 'batch', batch: { batch: 'b1', jumlah: 1, tujuan: 'x', hak_pakai_jelas: true } });
    expect(susun.status).not.toBe(403);
  });
});

describe('Fitur lain tidak berubah: varian di luar Batch Remix', () => {
  it('Editor tetap tidak boleh menyetujui varian; Reviewer tetap tidak boleh render / batal render', async () => {
    const ed = await setup('editor');
    expect((await ed.call(`/api/projects/${ed.varianId}/variant-approval`, { expected_revision: 1, approved: true })).status).toBe(403);
    const rev = await setup('reviewer');
    expect((await rev.call('/api/projects/p/variants/render', {})).status).toBe(403);
    expect((await rev.call(`/api/projects/${rev.varianId}/render`, {})).status).toBe(403);
    expect((await rev.call('/api/projects/p/render', {})).status).toBe(403);
    // Reviewer tetap boleh menyetujui varian di luar Batch Remix (aturan lama), tidak ditolak peran.
    expect((await rev.call(`/api/projects/${rev.varianId}/variant-approval`, { expected_revision: 1, approved: true })).status).not.toBe(403);
  });
});
