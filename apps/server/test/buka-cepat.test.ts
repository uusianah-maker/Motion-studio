// Open lag (Des): opening a Batch variant in Edit. Project summaries cached by manifest stat,
// rencana-tertunda reading jobs first, media list per project (used_by), cheap proxy poll, gzip.
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { createCopilot } from '../src/copilot.js';
import { type Workspace, initWorkspace, listEngineJobs, listProjectIds, pendingPlan, readProject } from '../src/core.js';
import { engineRoutes } from '../src/engine.js';
import { GZIP_MIN_BYTES, acceptsGzip } from '../src/http.js';
import type { ProxyQueue } from '../src/proxy.js';
import { apiRoutes, projectLiteStats } from '../src/routes.js';
import { ENGINE_DIR } from '../../../packages/core/dist/storage/engine.js';
import { manifestRel } from '../../../packages/core/dist/storage/workspace.js';
import { proxyPath } from '../../../packages/core/dist/storage/proxy.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

type Res = { status: number; headers: http.IncomingHttpHeaders; raw: Buffer; body: ReturnType<typeof JSON.parse> };

async function setup(opts: { busy?: (vid: string) => boolean; extra?: Parameters<typeof createApp>[0]['routes'] } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-buka-'));
  cleanup.push(async () => {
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
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const proxies: ProxyQueue = { enqueue: async () => undefined, busy: (_ws: Workspace, vid: string) => opts.busy?.(vid) ?? false, idle: async () => undefined };
  const copilot = createCopilot(ws);
  const app = createApp({ ws, routes: [...apiRoutes({ tmpDir: dir }, undefined, undefined, proxies), ...engineRoutes(ws, { copilot, config: null }), ...(opts.extra ?? [])] });
  const port = await app.listen(0);
  cleanup.push(() => app.close());
  const call = (method: string, p: string, body?: unknown, extra: { raw?: { bytes: Buffer; type: string }; headers?: Record<string, string> } = {}) =>
    new Promise<Res>((resolve, reject) => {
      const payload = extra.raw ? extra.raw.bytes : body !== undefined ? Buffer.from(JSON.stringify(body)) : undefined;
      const headers: Record<string, string> = { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, ...(extra.headers ?? {}) };
      if (payload) {
        headers['content-type'] = extra.raw ? extra.raw.type : 'application/json';
        headers['content-length'] = String(payload.length);
      }
      const r = http.request({ host: HOST, port, method, path: p, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const text = (res.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString('utf8');
          resolve({ status: res.statusCode ?? 0, headers: res.headers, raw, body: JSON.parse(text || '{}') });
        });
      });
      r.on('error', reject);
      r.end(payload);
    });
  const upload = async (scope: string) => {
    const up = await call('POST', `/api/media/import?${scope}`, undefined, { raw: { bytes: Buffer.from(`clip-${Math.random()}`), type: 'application/octet-stream' } });
    expect(up.status).toBe(200);
    return { media_id: up.body.media_id as string, version_id: up.body.version.version_id as string };
  };
  return { ws, call, upload };
}

const writeJob = async (ws: Workspace, projectId: string, jobId: string, over: Record<string, unknown>) => {
  const projDir = path.dirname(path.dirname(path.join(ws.root, ...manifestRel(projectId).split('/'))));
  const dir = path.join(projDir, ENGINE_DIR, jobId);
  await fsp.mkdir(dir, { recursive: true });
  const status = { schema: 'engine-status/1', job_id: jobId, project_id: projectId, mode: 'generate', state: 'siap', tahap: 'selesai', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: Date.now(), exit_code: 0, alasan: null, lease_id: null, ...over };
  await fsp.writeFile(path.join(dir, 'status.json'), JSON.stringify(status));
};

describe('GET /api/projects: summaries cached by manifest stat', () => {
  it('same answer as before; an unchanged manifest is not read again; an edited one is', async () => {
    const { call, upload } = await setup();
    await call('POST', '/api/projects', { name: 'Satu', project_id: 'p1' });
    await call('POST', '/api/projects', { name: 'Batch kemeja', project_id: 'p2', fitur: 'batch' });
    await call('POST', '/api/projects', { name: 'Hapus aku', project_id: 'p3' });
    await call('POST', '/api/projects/p3/hapus', { expected_revision: 0 });
    const first = await call('GET', '/api/projects');
    expect(first.status).toBe(200);
    expect(first.body.projects.map((p: { project_id: string }) => p.project_id)).toEqual(['p1', 'p2']);
    expect(first.body.projects[1]).toMatchObject({ project_id: 'p2', name: 'Batch kemeja', status: 'active', revision: 0, fitur: 'batch' });

    const before = projectLiteStats.reads;
    const again = await call('GET', '/api/projects');
    expect(again.body).toEqual(first.body);
    expect(projectLiteStats.reads - before).toBe(0);

    const media = await upload('scope=shared');
    await call('POST', '/api/projects/p1/edit', { expected_revision: 0, ops: [{ op: 'add_clip', track_kind: 'video', media, start_ms: 0, duration_ms: 1000 }] });
    const mid = projectLiteStats.reads;
    const after = await call('GET', '/api/projects');
    expect(projectLiteStats.reads - mid).toBe(1);
    expect(after.body.projects[0]).toMatchObject({ project_id: 'p1', revision: 1 });
  });

  it('variants follow the master feature and show their approval state; a broken manifest is listed as invalid', async () => {
    const { ws, call, upload } = await setup();
    await call('POST', '/api/projects', { name: 'Master', project_id: 'm', fitur: 'batch' });
    const media = await upload('scope=shared');
    await call('POST', '/api/projects/m/edit', { expected_revision: 0, ops: [{ op: 'add_clip', track_kind: 'video', media, start_ms: 0, duration_ms: 1000 }] });
    const v = await call('POST', '/api/projects/m/variants', { briefs: [{ label: 'Kotak', ratio: '1:1' }] });
    expect(v.status).toBe(200);
    const vid = v.body.variants[0].project_id as string;
    await call('POST', '/api/projects', { name: 'Rusak', project_id: 'r' });
    await fsp.writeFile(path.join(ws.root, ...manifestRel('r').split('/')), '{ rusak');
    const list = (await call('GET', '/api/projects')).body.projects as { project_id: string; fitur?: string; variant?: { state: string }; error?: string }[];
    expect(list.find((p) => p.project_id === vid)).toMatchObject({ fitur: 'batch', variant: { master_id: 'm', number: 1, state: 'draft' } });
    expect(list.find((p) => p.project_id === 'r')).toEqual({ project_id: 'r', error: 'PROJECT_INVALID' });
  });
});

describe('GET /api/engine/rencana-tertunda: jobs first', () => {
  it('does not read manifests of projects without a ready job, and answers like the old rule', async () => {
    const { ws, call } = await setup();
    for (const id of ['a', 'b', 'c', 'd']) await call('POST', '/api/projects', { name: id, project_id: id });
    await writeJob(ws, 'b', 'AYS-20261204-001', {}); // ready plan, empty timeline → pending
    await writeJob(ws, 'c', 'AYS-20261204-001', { state: 'gagal' }); // failed → not
    await writeJob(ws, 'd', 'AYS-20261204-001', { mode: 'batch' }); // not a plan mode → not
    // Fill the cache once for everything (as the project list does), then count reads.
    await call('GET', '/api/projects');
    const before = projectLiteStats.reads;
    const r = await call('GET', '/api/engine/rencana-tertunda');
    expect(r.status).toBe(200);
    expect(r.body.tertunda).toEqual([{ project_id: 'b', job_id: 'AYS-20261204-001', mode: 'generate' }]);
    expect(projectLiteStats.reads - before).toBe(0);

    // Old implementation on the same data.
    const old: { project_id: string; job_id: string; mode: string }[] = [];
    for (const id of await listProjectIds(ws)) {
      const m = await readProject(ws, id).catch(() => null);
      if (!m) continue;
      const p = pendingPlan(m, await listEngineJobs(ws, id));
      if (p) old.push({ project_id: id, job_id: p.job_id, mode: p.mode });
    }
    expect(r.body.tertunda).toEqual(old);
  });
});

describe('GET /api/media?used_by= and /api/media/proxy-status', () => {
  it('used_by keeps only the media this project uses + its own uploads; the default list is unchanged', async () => {
    const { ws, call, upload } = await setup({ busy: (vid) => vid === 'sibuk' });
    await call('POST', '/api/projects', { name: 'P', project_id: 'p' });
    await call('POST', '/api/projects', { name: 'Q', project_id: 'q' });
    const used = await upload('scope=shared');
    const unused = await upload('scope=shared');
    const own = await upload('scope=project&project_id=p');
    const other = await upload('scope=project&project_id=q');
    await call('POST', '/api/projects/p/edit', { expected_revision: 0, ops: [{ op: 'add_clip', track_kind: 'video', media: used, start_ms: 0, duration_ms: 1000 }] });

    const all = await call('GET', '/api/media?scope=all');
    const ids = (r: Res) => (r.body.media as { media_id: string }[]).map((m) => m.media_id).sort();
    expect(ids(all)).toEqual([used, unused, own, other].map((m) => m.media_id).sort());
    expect(ids(await call('GET', '/api/media'))).toEqual(ids(all));
    expect(ids(await call('GET', '/api/media?used_by=p'))).toEqual([used.media_id, own.media_id].sort());
    expect(ids(await call('GET', '/api/media?scope=shared&used_by=p'))).toEqual([used.media_id]);
    expect((await call('GET', '/api/media?used_by=nope')).status).toBe(404);
    expect((await call('GET', '/api/media?used_by=..%2Fx')).status).toBe(400);
    // Rows look exactly like the full list's rows.
    const row = (all.body.media as { media_id: string }[]).find((m) => m.media_id === used.media_id);
    expect((await call('GET', '/api/media?used_by=p')).body.media.find((m: { media_id: string }) => m.media_id === used.media_id)).toEqual(row);

    // Proxy readiness: list + cheap poll agree.
    const pp = proxyPath(ws, used.version_id);
    await fsp.mkdir(path.dirname(pp), { recursive: true });
    await fsp.writeFile(pp, 'x');
    const listed = (await call('GET', '/api/media?used_by=p')).body.media as { media_id: string; proxy: string | null }[];
    expect(listed.find((m) => m.media_id === used.media_id)!.proxy).toBe('siap');
    expect(listed.find((m) => m.media_id === own.media_id)!.proxy).toBeNull();
    const poll = await call('GET', `/api/media/proxy-status?version_ids=${used.version_id},${own.version_id},sibuk`);
    expect(poll.status).toBe(200);
    expect(poll.body.proxy).toEqual({ [used.version_id]: 'siap', [own.version_id]: null, sibuk: 'proses' });
    expect((await call('GET', '/api/media/proxy-status')).status).toBe(400);
    expect((await call('GET', '/api/media/proxy-status?version_ids=a/b')).status).toBe(400);
  });

  it('the media list sees a registry change at once (read-only cache)', async () => {
    const { call, upload } = await setup();
    const a = await upload('scope=shared');
    expect((await call('GET', '/api/media')).body.media).toHaveLength(1);
    const b = await upload('scope=shared');
    expect(((await call('GET', '/api/media')).body.media as { media_id: string }[]).map((m) => m.media_id).sort()).toEqual([a.media_id, b.media_id].sort());
  });
});

describe('gzip for large JSON', () => {
  const big = { method: 'GET' as const, path: '/api/uji-besar', handle: async () => ({ isi: 'motion '.repeat(GZIP_MIN_BYTES / 4) }) };

  it('large answers are gzipped when the client accepts it; small ones and other clients unchanged', async () => {
    const { call } = await setup({ extra: [big] });
    const z = await call('GET', '/api/uji-besar', undefined, { headers: { 'accept-encoding': 'gzip, deflate, br' } });
    expect(z.status).toBe(200);
    expect(z.headers['content-encoding']).toBe('gzip');
    expect(z.headers.vary).toBe('Accept-Encoding');
    expect(Number(z.headers['content-length'])).toBe(z.raw.length);
    expect(z.raw.length).toBeLessThan(GZIP_MIN_BYTES / 4);
    expect(z.body.isi).toBe('motion '.repeat(GZIP_MIN_BYTES / 4));
    expect(z.headers['cache-control']).toBe('no-store');

    const plain = await call('GET', '/api/uji-besar');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body).toEqual(z.body);

    const small = await call('GET', '/api/health', undefined, { headers: { 'accept-encoding': 'gzip' } });
    expect(small.headers['content-encoding']).toBeUndefined();
    expect(small.body).toEqual({ ok: true });

    const refused = await call('GET', '/api/uji-besar', undefined, { headers: { 'accept-encoding': 'gzip;q=0, deflate' } });
    expect(refused.headers['content-encoding']).toBeUndefined();
  });

  it('acceptsGzip reads the header like a browser means it', () => {
    const req = (v?: string) => ({ headers: v === undefined ? {} : { 'accept-encoding': v } }) as http.IncomingMessage;
    expect(acceptsGzip(req('gzip, deflate, br, zstd'))).toBe(true);
    expect(acceptsGzip(req('br;q=1.0, gzip;q=0.8'))).toBe(true);
    expect(acceptsGzip(req('*'))).toBe(true);
    expect(acceptsGzip(req('gzip;q=0'))).toBe(false);
    expect(acceptsGzip(req('identity'))).toBe(false);
    expect(acceptsGzip(req())).toBe(false);
  });
});
