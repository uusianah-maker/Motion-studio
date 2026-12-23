import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buatAgen, periksaTugas } from '../../agen-render/agen.mjs';
import { HOST, createApp } from '../src/app.js';
import { type EncodeJob, initWorkspace } from '../src/core.js';
import { createRenderJobs } from '../src/render.js';
import { argsUntukAgen, createRenderLokal } from '../src/renderLokal.js';
import { allowedRoles } from '../src/roles.js';
import { apiRoutes } from '../src/routes.js';

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../audit/T01/fixtures');
const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const hasFfmpeg = (() => {
  try {
    execFileSync(FFMPEG, ['-version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
})();
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function setup(o: { cadangan?: (j: EncodeJob) => Promise<void>; tungguMs?: number; hilangMs?: number } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-lokal-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  await fsp.mkdir(path.join(dir, 'render'));
  const jam = { geser: 0 };
  const pindah: string[] = [];
  const lokal = await createRenderLokal({ stateDir: path.join(dir, 'state'), cekMs: 20, pollMs: 300, now: () => Date.now() + jam.geser, onError: (e) => pindah.push(String(e)), ...o });
  const jobs = createRenderJobs(ws, { tmpRoot: path.join(dir, 'render'), settings: { short_side: 240, preset: 'ultrafast' }, encodeLokal: lokal.encode });
  const app = createApp({ ws, routes: [...apiRoutes({ tmpDir: dir }, undefined, jobs, undefined, lokal.siap), ...lokal.routes] });
  const port = await app.listen(0);
  const asal = `http://${HOST}:${port}`;
  cleanup.push(async () => {
    await jobs.stopAll();
    app.server.closeAllConnections();
    await app.close();
  });
  const api = async (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(asal + p, { method, headers: { authorization: `Bearer ${app.token}`, ...(body instanceof Uint8Array ? {} : body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body === undefined ? {} : { body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) }) });
    return { status: r.status, json: (await r.json().catch(() => null)) as ReturnType<typeof JSON.parse> };
  };
  const up = await api('POST', '/api/media/import?scope=shared', await fsp.readFile(path.join(FIX, 'sample_8s_9x16.mp4')), { 'content-type': 'application/octet-stream', 'x-file-name': 'clip.mp4' });
  await api('POST', '/api/projects', { name: 'Uji Lokal', project_id: 'uji' });
  const media = { media_id: up.json.media_id, version_id: up.json.version.version_id };
  await api('POST', '/api/projects/uji/edit', {
    expected_revision: 0,
    ops: [
      { op: 'add_clip', track_kind: 'video', media, start_ms: 0, duration_ms: 1500 },
      { op: 'add_clip', track_kind: 'text', text: 'Halo tim', start_ms: 0, duration_ms: 1000 },
    ],
  });
  const pasang = async () => {
    const { kode } = (await api('POST', '/api/render-lokal/kode', {})).json;
    const r = await api('POST', '/api/render-lokal/agen/pasang', { kode, nama: 'PC <Ayu>' }, { authorization: '' });
    return { kode, token: r.json.token as string };
  };
  const agen = (token: string, ffmpeg = FFMPEG) => {
    const log: string[] = [];
    const a = buatAgen({ server: asal, token, ffmpeg, kerja: path.join(dir, 'pc'), log: (s: string) => void log.push(s), jeda: 50 });
    cleanup.push(async () => a.tutup());
    // One poll lasts 300 ms here; the server may still be preparing the render.
    const sampaiAda = async () => {
      for (let i = 0; i < 60; i++) {
        const r = await a.sekali();
        if (r) return r;
      }
      return null;
    };
    return Object.assign(a, { log, sampaiAda });
  };
  const render = (body: object = {}) => api('POST', '/api/projects/uji/render', { di_komputer: true, ...body });
  const tunggu = async (id: string, ok = (j: { status: string }) => !['queued', 'running'].includes(j.status)) => {
    for (const t0 = Date.now(); ; ) {
      const j = (await api('GET', `/api/render/jobs/${id}`)).json.job;
      if (ok(j)) return j;
      if (Date.now() - t0 > 40_000) throw new Error(`timeout ${JSON.stringify(j)}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  return { dir, api, pasang, agen, render, tunggu, jam, lokal, pindah };
}

describe('render lokal: aturan', () => {
  it('the plan sent to a computer has no server path', () => {
    const m = path.resolve('/rahasia/PROJECTS/a.MP4');
    expect(argsUntukAgen(['-y', '-i', m, '-loop', '1', '-i', m, 'out.mp4'], [m]).args).toEqual(['-y', '-i', 'masuk0.mp4', '-loop', '1', '-i', 'masuk0.mp4', 'out.mp4']);
    expect(() => argsUntukAgen(['-i', m, 'out.mp4'], [])).toThrow();
    expect(() => argsUntukAgen(['-i', '../x', 'out.mp4'], [])).toThrow();
  });
  it('the program refuses tasks that reach outside their folder', () => {
    const t = (args: string[], nama = 'masuk0.mp4') => () => periksaTugas({ id: 'tl_1', nama: 'x', args, berkas: [{ nama, size: 1 }] });
    expect(t(['-i', 'masuk0.mp4', 'out.mp4'])).not.toThrow();
    for (const buruk of ['C:\\Users\\a', '/etc/passwd', '..\\x', 'https://jahat.example/x']) expect(t(['-i', buruk, 'out.mp4']), buruk).toThrow();
    expect(t(['-i', 'lain.mp4', 'out.mp4'])).toThrow();
    expect(t(['-i', 'masuk0.mp4', 'C:\\out.mp4'])).toThrow();
    expect(t(['-i', 'masuk0.mp4', 'out.mp4'], '..\\..\\jahat.exe')).toThrow();
  });
  it('every role may use its own computer', () => {
    expect(allowedRoles('POST', '/api/render-lokal/kode')).toContain('reviewer');
  });
});

describe('render lokal: sambungan', () => {
  it('one-time code, own key, removable; nothing without the key', async () => {
    const s = await setup();
    expect((await s.api('GET', '/api/render-lokal')).json).toEqual({ siap: false, perangkat: [], program: null });
    expect((await s.render()).status).toBe(409);
    const { kode, token } = await s.pasang();
    expect((await s.api('POST', '/api/render-lokal/agen/pasang', { kode, nama: 'x' })).status).toBe(401);
    const info = (await s.api('GET', '/api/render-lokal')).json;
    expect(info).toMatchObject({ siap: true, perangkat: [{ nama: 'PC Ayu', aktif: true }] });
    expect(await fsp.readFile(path.join(s.dir, 'state', 'render-lokal.json'), 'utf8')).not.toContain(token);
    expect((await s.api('POST', '/api/render-lokal/agen/ambil', {}, { 'x-motion-render': 'a'.repeat(64) })).status).toBe(401);
    expect((await s.api('POST', '/api/render-lokal/agen/ambil', {}, { 'x-motion-render': token })).json).toEqual({ tugas: null });
    s.jam.geser = 60_000;
    expect((await s.api('GET', '/api/render-lokal')).json.siap).toBe(false);
    expect((await s.api('POST', `/api/render-lokal/perangkat/${info.perangkat[0].id}/lepas`, {})).status).toBe(200);
    expect((await s.api('POST', '/api/render-lokal/agen/ambil', {}, { 'x-motion-render': token })).status).toBe(401);
    const lama = (await s.api('POST', '/api/render-lokal/kode', {})).json.kode;
    s.jam.geser += 11 * 60_000;
    expect((await s.api('POST', '/api/render-lokal/agen/pasang', { kode: lama })).status).toBe(401);
  });
  it('a removed team member loses the device; another account never gets the task', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-lokal-'));
    cleanup.push(() => fsp.rm(dir, { recursive: true, force: true }));
    const boleh = new Set(['a@x.id']);
    const l = await createRenderLokal({ stateDir: dir, diizinkan: (e) => boleh.has(e), cadangan: async () => undefined });
    const rute = (p: string) => l.routes.find((r) => r.path === p)!;
    const { kode } = (await rute('/api/render-lokal/kode').handle({ user: { email: 'A@x.id' } } as never)) as { kode: string };
    const req = Object.assign((async function* () { yield Buffer.from(JSON.stringify({ kode })); })(), { headers: { 'content-type': 'application/json' } });
    await rute('/api/render-lokal/agen/pasang').handle({ req } as never);
    expect(l.siap('a@x.id')).toBe(true);
    expect(l.siap('b@x.id')).toBe(false);
    boleh.clear();
    expect(l.siap('a@x.id')).toBe(false);
  });
});

describe.skipIf(!hasFfmpeg)('render lokal: dari ujung ke ujung', () => {
  it('encodes on the computer, server verifies and saves; media is downloaded once', async () => {
    const s = await setup({ cadangan: async () => Promise.reject(new Error('server tidak boleh ikut merender')) });
    const a = s.agen((await s.pasang()).token);
    for (const ke of [1, 2]) {
      const { job } = (await s.render()).json;
      expect(job.tempat).toBe('komputer');
      expect(await a.sampaiAda()).toBe('selesai');
      const j = await s.tunggu(job.job_id);
      expect(j).toMatchObject({ status: 'completed', tempat: 'komputer', output: { width: 240, height: 426, metadata_clean: true } });
      expect(a.log.filter((x) => x.includes('Mengunduh')), `render ${ke}`).toHaveLength(1);
    }
    expect((await s.api('GET', '/api/projects/uji/renders')).json.outputs).toHaveLength(2);
    expect(await fsp.readdir(path.join(s.dir, 'pc', 'tugas'))).toEqual([]);
  }, 90_000);

  it('failed there, closed program, and cancel', async () => {
    const s = await setup({ tungguMs: 100, hilangMs: 400 });
    const { token } = await s.pasang();
    // FFmpeg missing on that computer: the server finishes it.
    const rusak = s.agen(token, path.join(s.dir, 'tidak-ada.exe'));
    const j1 = (await s.render()).json.job;
    expect(await rusak.sampaiAda()).toBe('gagal');
    expect(await s.tunggu(j1.job_id)).toMatchObject({ status: 'completed', tempat: 'pindah_server' });
    // Took the task and went silent.
    const j2 = (await s.render()).json.job;
    const ambil = async () => {
      for (;;) {
        const { tugas } = (await s.api('POST', '/api/render-lokal/agen/ambil', {}, { 'x-motion-render': token })).json;
        if (tugas) return tugas;
      }
    };
    const tugas = await ambil();
    expect(tugas.args.join(' ')).not.toMatch(/PROJECTS|SHARED|[A-Z]:[\\/]/);
    expect(await s.tunggu(j2.job_id)).toMatchObject({ status: 'completed', tempat: 'pindah_server' });
    expect((await s.api('GET', `/api/render-lokal/agen/tugas/${tugas.id}/berkas/0`, undefined, { 'x-motion-render': token })).status).toBe(404);
    // Cancel while the computer holds it; a wrong checksum is refused.
    const j3 = (await s.render()).json.job;
    const t3 = await ambil();
    expect((await s.api('PUT', `/api/render-lokal/agen/tugas/${t3.id}/hasil`, new Uint8Array([1, 2, 3]), { 'x-motion-render': token, 'x-sha256': '0'.repeat(64) })).status).toBe(400);
    await s.api('POST', `/api/render/jobs/${j3.job_id}/cancel`, {});
    expect((await s.tunggu(j3.job_id)).status).toBe('cancelled');
    expect((await s.api('POST', `/api/render-lokal/agen/tugas/${t3.id}/kemajuan`, { ms: 1 }, { 'x-motion-render': token })).status).toBe(404);
  }, 90_000);
});
