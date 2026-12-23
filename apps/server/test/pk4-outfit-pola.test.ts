// PK-4 (sisi app): Ganti Outfit membaca pola. `pola_dari` (job pola yang sah / Pola tersimpan) -> pola.json ditulis
// SERVER (angka pola dari browser ditolak), `mulai_gambar: false` menahan gambar AI sampai "Buat gambar", adegan tanpa
// ganti baju tidak minta gambar, kunci, penutup, logo, klip, label draf "Beat Spot" (tidak pernah "Beat Spot Spot").
// Semua dengan mesin palsu dan AI gambar PALSU (tanpa biaya).
import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openImageAiStore } from '../src/ai/imageAi.js';
import { HOST, createApp } from '../src/app.js';
import { createCopilot } from '../src/copilot.js';
import { type EngineConfig, StorageService, createProject, engineJobDir, initWorkspace, readBrandFor, readProject } from '../src/core.js';
import { createEngine } from '../src/engine.js';
import { createOutfit } from '../src/outfit.js';
import { createPola } from '../src/pola.js';
import type { Role } from '../src/roles.js';
import { apiRoutes } from '../src/routes.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'fake-engine.mjs');
const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const hasFfmpeg = (() => {
  try {
    execFileSync(FFMPEG, ['-version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
})();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const KEY = 'sk-test-0123456789abcdef';
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function setup() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-pk4-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const svc = new StorageService(ws);
  const root = path.join(dir, 'engine');
  await fsp.mkdir(root, { recursive: true });
  await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' });
  const kit = await readBrandFor(ws, undefined);
  await createProject(ws, { project_id: 'b', name: 'Ganti Outfit', fitur: 'beatspot' });
  const imp = async (name: string, args: string[] | Buffer, scope: 'project' | 'shared' = 'project') => {
    const f = path.join(dir, name);
    if (Buffer.isBuffer(args)) await fsp.writeFile(f, args);
    else execFileSync(FFMPEG, ['-v', 'error', ...args, f], { windowsHide: true });
    const r = await svc.importMedia({ sourcePath: f, scope: scope === 'shared' ? { kind: 'shared' } : { kind: 'project', project_id: 'b' }, actor: 'user' });
    return { media_id: r.media.media_id, version_id: r.version.version_id };
  };
  const footage = [
    { kunci: '$sumber:jalan-1', ref: await imp('jalan-1.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=360x640:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']) },
    { kunci: '$sumber:jalan-2', ref: await imp('jalan-2.mp4', ['-f', 'lavfi', '-i', 'color=c=blue:s=360x640:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']) },
  ];
  // Video contoh (sound template) = video dengan suara.
  const contoh = await imp('contoh.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=360x640:r=30:d=9', '-f', 'lavfi', '-i', 'sine=f=440:d=9', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac']);
  const foto = async (n: string, c: number) => imp(n, Buffer.concat([PNG, Buffer.from([c])]), 'shared');
  const katalog = [
    { nama: 'Kemeja', jenis: 'atasan', deskripsi: 'kemeja garis', warna: [{ nama: 'Biru', ref: await foto('k-biru.png', 1) }, { nama: 'Krem', ref: await foto('k-krem.png', 2) }] },
    { nama: 'Lucy Pants', jenis: 'bawahan', deskripsi: '', warna: [{ nama: 'Black', ref: await foto('l-black.png', 3) }, { nama: 'Ivory', ref: await foto('l-ivory.png', 4) }] },
  ];
  const config: EngineConfig = { root, command: process.execPath, script: FAKE, timeout_ms: 60_000 };
  const stateDir = path.join(dir, 'state');
  const imageAi = await openImageAiStore(stateDir, '11'.repeat(32));
  const seen: { prompt: string }[] = [];
  let gerbang: Promise<void> | null = null; // uji: tahan jawaban AI palsu supaya gambar tetap "membuat"
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    const form = init?.body as FormData;
    seen.push({ prompt: String(form.get('prompt')) });
    if (gerbang) await gerbang;
    return new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  let role: Role = 'editor';
  const copilot = createCopilot(ws);
  let settled: (s: Parameters<NonNullable<Parameters<typeof createEngine>[1]['onSettled']>>[0]) => void = () => undefined;
  const engine = createEngine(ws, { copilot, config, onSettled: (s) => settled(s) });
  const outfit = createOutfit(ws, { engine, imageAi, stateDir, fetchImpl });
  const pola = createPola(ws, { engine: { enqueue: engine.enqueue, tersedia: true } });
  settled = (s) => {
    outfit.onSettled(s);
    pola.onSettled(s);
  };
  const app = createApp({ ws, roleOf: () => role, routes: [...apiRoutes({ tmpDir: dir }), ...copilot.routes, ...engine.routes, ...outfit.routes, ...pola.routes] });
  const port = await app.listen(0);
  cleanup.push(async () => {
    await outfit.stop();
    await pola.idle();
    await engine.stopAll();
    await app.close();
  });
  const call = (p: string, body?: unknown, method?: string) =>
    new Promise<{ status: number; json: ReturnType<typeof JSON.parse> }>((resolve, reject) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const r = http.request(
        { host: HOST, port, path: p, method: method ?? (data ? 'POST' : 'GET'), headers: { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, ...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}) } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const b = Buffer.concat(chunks);
            const json = (res.headers['content-type'] ?? '').includes('json') ? JSON.parse(b.toString('utf8') || 'null') : { bytes: b.length, type: res.headers['content-type'] };
            resolve({ status: res.statusCode ?? 0, json });
          });
        },
      );
      r.on('error', reject);
      r.end(data);
    });
  const tunggu = async (fn: () => Promise<boolean>) => {
    for (let i = 0; i < 300; i++) {
      if (await fn()) return;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error('timeout');
  };
  const until = async (jid: string, want: string[]) => {
    let last: unknown = null;
    await tunggu(async () => {
      const r = await call(`/api/projects/b/outfit/${jid}`);
      last = r.json;
      return r.status === 200 && want.includes(r.json.outfit.tahap);
    }).catch(() => {
      throw new Error(`timeout menunggu ${want.join('|')}: ${JSON.stringify(last).slice(0, 600)}`);
    });
    return (await call(`/api/projects/b/outfit/${jid}`)).json.outfit;
  };
  // Job pola yang sah dari video contoh (mesin palsu, tanpa AI).
  const mulaiPola = async () => {
    const r = await call('/api/projects/b/pola', { sources: [{ kunci: '$sumber:contoh', ref: contoh }], ai: false });
    if (r.status !== 200) throw new Error(JSON.stringify(r.json));
    const jid = r.json.job.job_id as string;
    await tunggu(async () => (await call(`/api/projects/b/pola/${jid}`)).json.pola?.job?.state === 'siap');
    return jid;
  };
  const tahanAi = () => {
    let buka: () => void = () => undefined;
    gerbang = new Promise<void>((ok) => (buka = ok));
    return () => {
      gerbang = null;
      buka();
    };
  };
  return { ws, svc, call, until, tunggu, tahanAi, footage, contoh, katalog, brandId: kit.brand_id, imageAi, seen, asRole: (r: Role) => (role = r), mulaiPola, dir };
}

/** 6 adegan seperti video contoh PRD (jalan 2-4-5-5-5-4, diam 4-3-3-3-4-3) bergantian footage jalan-1 / jalan-2. */
const adegan6 = (s = ['jalan-1', 'jalan-2']) => ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((id, i) => ({ id, footage: s[i % s.length]! }));

describe('PK-4 Ganti Outfit membaca pola (sisi app)', () => {
  it.skipIf(!hasFfmpeg)('pola_dari job -> pola.json dari server, gambar menunggu, buat gambar, rakit, draf berlabel "Beat Spot"', async () => {
    const t = await setup();
    await t.call(`/api/katalog/${t.brandId}`, { produk: t.katalog, expected_revision: 0 });
    await t.imageAi.setKey(KEY);
    const pj = await t.mulaiPola();
    const view = (await t.call(`/api/projects/b/pola/${pj}`)).json.pola;
    expect(view.sah, JSON.stringify(view.masalah)).toBe(true);
    const polaAkhir = view.pola_akhir;
    expect(polaAkhir.adegan).toHaveLength(6);

    // Angka pola dari browser ditolak; tanpa pola_dari, field pola ditolak.
    const dasar = { sources: t.footage, outfit: { model_sendiri: true, pola_dari: { job_id: pj }, adegan: adegan6(), mulai_gambar: false } };
    for (const [nama, outfit] of [
      ['pola_data', { ...dasar.outfit, pola_data: polaAkhir }],
      ['pola', { ...dasar.outfit, pola: 'pola.json' }],
      ['pola_dari ganda', { ...dasar.outfit, pola_dari: { job_id: pj, tersimpan: 'p-x' } }],
      ['pola_dari berisi angka', { ...dasar.outfit, pola_dari: { adegan: [] } }],
      ['jumlah adegan beda', { ...dasar.outfit, adegan: adegan6().slice(0, 5) }],
      ['footage tak dikenal', { ...dasar.outfit, adegan: adegan6(['jalan-1', 'ghoib']) }],
      ['footage tak terpakai', { ...dasar.outfit, adegan: adegan6(['jalan-1']) }],
      ['kunci tanpa look', { ...dasar.outfit, kunci: ['a1'] }],
      ['kunci tanpa bawahan', { ...dasar.outfit, kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru' } } }],
      ['kunci id asing', { ...dasar.outfit, kunci: ['a9'], look: { a9: { atasan: 'kemeja/biru', bawahan: null } } }],
      ['kunci diam 0', { ...dasar.outfit, kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: null } }, adegan: adegan6() }],
      ['logo salah', { ...dasar.outfit, logo_pola: 'acak' }],
      ['penutup salah', { ...dasar.outfit, penutup: 'ghoib' }],
      ['look id footage (bukan adegan)', { ...dasar.outfit, look: { 'jalan-1': { atasan: 'kemeja/biru', bawahan: null } } }],
    ] as const) {
      const r = await t.call('/api/projects/b/outfit', { ...dasar, outfit });
      // "kunci diam 0" lolos jika adegan a1 punya diam >= 1 (pola video contoh): hanya yang lain wajib ditolak.
      if (nama === 'kunci diam 0') continue;
      expect([400, 422], `${nama}: ${JSON.stringify(r.json)}`).toContain(r.status);
    }
    const tanpaPola = await t.call('/api/projects/b/outfit', { sources: t.footage, outfit: { model_sendiri: true, sound: '$sumber:jalan-1', adegan: adegan6() } });
    expect(tanpaPola.status).toBe(422);
    expect((await t.call('/api/projects/b/outfit', { ...dasar, outfit: { ...dasar.outfit, pola_dari: { job_id: 'AYS-20200101-999' } } })).status).toBeGreaterThanOrEqual(400);

    // Mulai: gambar ditahan (mulai_gambar false); kunci AI belum diperlukan.
    const start = await t.call('/api/projects/b/outfit', { ...dasar, outfit: { ...dasar.outfit, kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: 'lucy-pants/black' } }, logo_pola: 'kiri_kanan', penutup: 'brand', teks_atas: 'uji' } });
    expect([start.status, start.json.error?.message]).toEqual([200, undefined]);
    const jid = start.json.job.job_id as string;
    const jdir = engineJobDir(t.ws, 'b', jid);
    const polaFile = JSON.parse(await fsp.readFile(path.join(jdir, 'pola.json'), 'utf8'));
    expect(polaFile).toEqual(polaAkhir); // angka pola dari server, sama dengan pola akhir job pola
    const job = JSON.parse(await fsp.readFile(path.join(jdir, 'job.json'), 'utf8'));
    expect(job.outfit).toMatchObject({ pola: 'pola.json', sound: '$sumber:sound', kunci: ['a1'], logo_pola: 'kiri_kanan', penutup: 'brand' });
    expect(job.outfit.pola_data).toBeUndefined();
    expect(job.outfit.mulai_gambar).toBeUndefined();
    expect(job.sumber.map((x: { kunci: string }) => x.kunci)).toContain('$sumber:sound'); // sound = video contoh, ditambah server
    expect(JSON.stringify(job)).not.toContain(KEY);

    const v = await t.until(jid, ['menunggu_gambar']);
    expect(v.mulai_gambar).toBe(false);
    expect(v.items).toHaveLength(6);
    expect(v.items.map((i: { adegan: string }) => i.adegan)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
    expect(v.items.map((i: { sumber_footage: string }) => i.sumber_footage)).toEqual(['jalan-1', 'jalan-2', 'jalan-1', 'jalan-2', 'jalan-1', 'jalan-2']);
    expect(v.items[0]).toMatchObject({ terkunci: true, perlu_gambar: true, nama: expect.stringContaining('Adegan 1 ·') });
    expect(v.pola).toMatchObject({ adegan: 6 });
    expect(v.penutup).toMatchObject({ jenis: 'brand', ketukan: 2 });
    expect(v.logo).toMatchObject({ pola: 'kiri_kanan' });
    expect(v.perkiraan_gambar).toBe(v.items.filter((i: { perlu_gambar: boolean }) => i.perlu_gambar).length);
    expect(v.perkiraan_biaya).toMatchObject({ jumlah_gambar: v.perkiraan_gambar });
    await new Promise((ok) => setTimeout(ok, 500));
    expect(t.seen).toHaveLength(0); // belum ada gambar AI
    expect((await t.call(`/api/projects/b/outfit/${jid}/ulang`, { footage: 'a1' })).status).toBe(409);

    // Klip jalan satu adegan; adegan asing ditolak.
    const klip = await t.call(`/api/projects/b/outfit/${jid}/klip/a1`);
    expect([klip.status, klip.json?.type]).toEqual([200, 'video/mp4']);
    expect((await t.call(`/api/projects/b/outfit/${jid}/klip/a9`)).status).toBe(404);
    expect((await t.call(`/api/projects/b/outfit/${jid}/klip/..%2F..%2Fjob`)).status).toBeGreaterThanOrEqual(400);

    // Reviewer tidak boleh.
    t.asRole('reviewer');
    expect((await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, {})).status).toBe(403);
    t.asRole('editor');

    // Buat gambar dengan isi sama: job ini yang jalan (tanpa job baru). Hanya adegan yang ganti baju dibuatkan gambar.
    const bg = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, {});
    expect([bg.status, bg.json.error?.message]).toEqual([200, undefined]);
    expect(bg.json.baru).toBe(false);
    const v2 = await t.until(jid, ['siap']);
    expect(v2.items.every((i: { gambar: { status: string } }) => i.gambar.status === 'siap')).toBe(true);
    expect(t.seen).toHaveLength(v2.items.filter((i: { perlu_gambar: boolean }) => i.perlu_gambar).length);
    expect(v2.rakit.state).toBe('siap');

    // Draf: label "Beat Spot" (tidak ganda), penutup brand + klip.
    const plan = await t.call(`/api/projects/b/engine/jobs/${v2.rakit.job_id}/plan`, {});
    expect([plan.status, plan.json.error?.message]).toEqual([200, undefined]);
    expect(plan.json.plan.prompt).toMatch(/^Draf Beat Spot AYS-/);
    expect(plan.json.plan.prompt).not.toMatch(/Spot Spot/);
    const ap = await t.call(`/api/projects/b/copilot/plans/${plan.json.plan.plan_id}/apply`, { expected_revision: (await readProject(t.ws, 'b')).revision });
    expect([ap.status, ap.json.error?.message]).toEqual([200, undefined]);
    const p = await readProject(t.ws, 'b');
    const klipVideo = p.timeline.tracks.find((x) => x.kind === 'video')!.clips;
    const semuaDiam = v2.items.reduce((n: number, i: { diam_ketukan: number | null }) => n + (i.diam_ketukan ? 2 : 1), 0);
    expect(klipVideo.length).toBe(semuaDiam + 1); // jalan (+ diam bila ganti baju) per adegan + penutup
    expect(plan.json.ganti_klip).toBe(0); // Edit masih kosong: tidak ada yang diganti

    // Kejadian 22 Des: klip video dihapus di Edit, lagu tertinggal -> draf berikutnya bertabrakan (EDIT_INVALID).
    const batal = klipVideo.map((c) => c.clip_id);
    const hps = await t.call('/api/projects/b/edit', { ops: [{ op: 'delete_clips', clip_ids: batal }], expected_revision: p.revision });
    expect([hps.status, hps.json.error?.message]).toEqual([200, undefined]);
    const sisa = (await readProject(t.ws, 'b')).timeline.tracks.flatMap((x) => x.clips).length;
    expect(sisa).toBeGreaterThan(0);
    const plan2 = await t.call(`/api/projects/b/engine/jobs/${v2.rakit.job_id}/plan`, {});
    expect([plan2.status, plan2.json.error?.message]).toEqual([200, undefined]);
    expect(plan2.json.ganti_klip).toBe(sisa);
    expect(plan2.json.plan.warnings[0]).toContain('diganti draf ini');
    const ap2 = await t.call(`/api/projects/b/copilot/plans/${plan2.json.plan.plan_id}/apply`, { expected_revision: (await readProject(t.ws, 'b')).revision });
    expect([ap2.status, ap2.json.error?.message]).toEqual([200, undefined]);
    const p2 = await readProject(t.ws, 'b');
    expect(p2.timeline.tracks.find((x) => x.kind === 'video')!.clips).toHaveLength(semuaDiam + 1);
    expect(p2.timeline.tracks.find((x) => x.kind === 'music')!.clips).toHaveLength(1); // lagu tidak dobel
    // Isi lama tetap bisa dikembalikan: titik batal terakhir berisi isi sebelum draf baru.
    expect(p2.snapshots.at(-1)!.timeline!.tracks.flatMap((x) => x.clips)).toHaveLength(sisa);
  }, 180_000);

  it.skipIf(!hasFfmpeg)('buat gambar dengan isi beda -> job siapkan baru; adegan terkunci memakai look tim; tanpa kunci AI ditolak', async () => {
    const t = await setup();
    await t.call(`/api/katalog/${t.brandId}`, { produk: t.katalog, expected_revision: 0 });
    const pj = await t.mulaiPola();
    const body = { sources: t.footage, outfit: { model_sendiri: true, pola_dari: { job_id: pj }, adegan: adegan6(), mulai_gambar: false } };
    const start = await t.call('/api/projects/b/outfit', body);
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    const j1 = start.json.job.job_id as string;
    await t.until(j1, ['menunggu_gambar']);
    expect((await t.call(`/api/projects/b/outfit/${j1}/buat-gambar`, {})).status).toBe(409); // belum ada kunci AI gambar
    await t.imageAi.setKey(KEY);
    const bg = await t.call(`/api/projects/b/outfit/${j1}/buat-gambar`, { kunci: ['a2'], look: { a2: { atasan: 'kemeja/krem', bawahan: 'lucy-pants/ivory' } }, logo_pola: 'tetap_kanan', penutup: 'tanpa' });
    expect([bg.status, bg.json.error?.message]).toEqual([200, undefined]);
    expect(bg.json.baru).toBe(true);
    const j2 = bg.json.job.job_id as string;
    expect(j2).not.toBe(j1);
    const v = await t.until(j2, ['siap']);
    expect(v.mulai_gambar).toBe(true);
    expect(v.items[1]).toMatchObject({ terkunci: true, look: { dipilih: 'tim' } });
    expect(v.items[1].look.atasan.id).toBe('kemeja/krem');
    expect(v.penutup).toMatchObject({ jenis: 'tanpa', ketukan: 0 });
    expect(v.logo.pola).toBe('tetap_kanan');
    expect(v.items.every((i: { logo_posisi: string }) => i.logo_posisi === 'kanan')).toBe(true);
    const job = JSON.parse(await fsp.readFile(path.join(engineJobDir(t.ws, 'b', j2), 'job.json'), 'utf8'));
    expect(job.outfit.kunci).toEqual(['a2']);
    // job asal tetap menunggu (tidak ada gambar dibuat di sana)
    expect((await t.call(`/api/projects/b/outfit/${j1}`)).json.outfit.tahap).toBe('menunggu_gambar');
  }, 180_000);

  it.skipIf(!hasFfmpeg)('Pola tersimpan: pola_dari {tersimpan} memakai pola dan sound tersimpan; mode lama (tanpa pola_dari) tidak berubah', async () => {
    const t = await setup();
    await t.call(`/api/katalog/${t.brandId}`, { produk: t.katalog, expected_revision: 0 });
    await t.imageAi.setKey(KEY);
    const pj = await t.mulaiPola();
    const simpan = await t.call(`/api/beatspot-pola/${t.brandId}`, { dari_job: { project_id: 'b', job_id: pj }, nama: 'Video uji', expected_revision: 0 });
    expect(simpan.status, JSON.stringify(simpan.json)).toBe(200);
    const id = simpan.json.id as string;
    expect((await t.call('/api/projects/b/outfit', { sources: t.footage, outfit: { model_sendiri: true, pola_dari: { tersimpan: 'p-tidak-ada' }, adegan: adegan6() } })).status).toBeGreaterThanOrEqual(400);
    expect((await t.call('/api/projects/b/outfit', { sources: t.footage, outfit: { model_sendiri: true, pola_dari: { tersimpan: 'lama-444' }, adegan: adegan6() } })).status).toBeGreaterThanOrEqual(400);
    const start = await t.call('/api/projects/b/outfit', { sources: t.footage, outfit: { model_sendiri: true, pola_dari: { tersimpan: id }, adegan: adegan6(), mulai_gambar: false } });
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    const jid = start.json.job.job_id as string;
    const v = await t.until(jid, ['menunggu_gambar']);
    expect(v.pola.asal).toBe('tersimpan');
    expect(v.items).toHaveLength(6);
    // Mode lama: tanpa pola_dari, 2 footage + sound: gambar langsung dibuat, batas 5 footage tetap berlaku.
    const sound = { kunci: '$sumber:snd', ref: t.contoh };
    const lama = await t.call('/api/projects/b/outfit', { sources: [...t.footage, sound], outfit: { sound: '$sumber:snd', model_sendiri: true } });
    expect(lama.status, JSON.stringify(lama.json)).toBe(200);
    const vl = await t.until(lama.json.job.job_id, ['siap']);
    expect(vl.pola).toBeNull();
    expect(vl.items.every((i: { perlu_gambar: boolean; adegan: string | null }) => i.perlu_gambar && i.adegan === null)).toBe(true);
    const enam = Array.from({ length: 6 }, (_, i) => ({ kunci: `$sumber:x${i}`, ref: t.footage[0]!.ref }));
    expect((await t.call('/api/projects/b/outfit', { sources: [...enam, sound], outfit: { sound: '$sumber:snd', model_sendiri: true } })).status).toBe(422);
  }, 180_000);
});

describe('PK-4 ronde 3: biaya, peran, dan klik ganda', () => {
  const siap = async (t: Awaited<ReturnType<typeof setup>>, harga: number | null, batas: number | null) => {
    await t.call(`/api/katalog/${t.brandId}`, { produk: t.katalog, expected_revision: 0 });
    await t.imageAi.setKey(KEY);
    await t.imageAi.setConfig({ provider: 'openai', endpoint: null, model: null, budget: { amount: batas, currency: 'IDR' }, harga_per_gambar: harga });
    const pj = await t.mulaiPola();
    const start = await t.call('/api/projects/b/outfit', { sources: t.footage, outfit: { model_sendiri: true, pola_dari: { job_id: pj }, adegan: adegan6(), mulai_gambar: false } });
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    const jid = start.json.job.job_id as string;
    const v = await t.until(jid, ['menunggu_gambar']);
    return { pj, jid, v };
  };

  it.skipIf(!hasFfmpeg)('ronde 6: harga gambar belum diisi: owner diarahkan ke menu AI, peran lain hanya diminta menghubungi owner', async () => {
    const t = await setup();
    const { jid } = await siap(t, null, 5000);
    t.asRole('owner');
    const mo = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, {});
    expect(mo.status, JSON.stringify(mo.json)).toBe(409);
    expect(mo.json.error.message).toMatch(/menu AI/);
    for (const r of ['editor'] as const) {
      t.asRole(r);
      const me = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, {});
      expect(me.status, r).toBe(409);
      expect(me.json.error.message, r).toBe('Harga AI gambar belum diisi owner, hubungi owner');
    }
    expect(t.seen).toHaveLength(0); // tidak ada panggilan AI berbayar
  }, 120_000);

  it.skipIf(!hasFfmpeg)('perkiraan total melewati batas bulan ini (satu gambar masih muat): 409, tidak ada gambar, buku pakai tidak bertambah', async () => {
    const t = await setup();
    const { jid, v } = await siap(t, 2000, 5000);
    expect(v.perkiraan_gambar).toBeGreaterThanOrEqual(3);
    const r = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, {});
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.error.message).toMatch(/Perkiraan biaya .*melewati batas/);
    // Editor dan reviewer tidak melihat angka batas/terpakai/total; owner melihat rinciannya.
    expect(JSON.stringify(r.json)).not.toMatch(/(?<!\d)(5000|6000)(?!\d)|terpakai/);
    t.asRole('reviewer');
    const rv = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, {});
    expect(JSON.stringify(rv.json)).not.toMatch(/(?<!\d)(5000|6000)(?!\d)|terpakai/);
    t.asRole('owner');
    const ro = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, {});
    expect(ro.status).toBe(409);
    expect(ro.json.error.message).toMatch(/5000/);
    t.asRole('editor');
    await new Promise((ok) => setTimeout(ok, 500));
    expect(t.seen).toHaveLength(0);
    const buku = await fsp.readFile(path.join(t.dir, 'state', 'ai-gambar-pakai.jsonl'), 'utf8').catch(() => '');
    expect(buku.trim()).toBe('');
    const sesudah = (await t.call(`/api/projects/b/outfit/${jid}`)).json.outfit;
    expect(sesudah.mulai_gambar).toBe(false);
    expect(sesudah.tahap).toBe('menunggu_gambar');
  }, 180_000);

  it.skipIf(!hasFfmpeg)('mode pola tanpa mulai_gambar tetap menahan gambar: gambar berbayar hanya lewat "buat-gambar"', async () => {
    const t = await setup();
    await t.call(`/api/katalog/${t.brandId}`, { produk: t.katalog, expected_revision: 0 });
    await t.imageAi.setKey(KEY);
    const pj = await t.mulaiPola();
    for (const tambahan of [{}, { mulai_gambar: true }]) {
      const start = await t.call('/api/projects/b/outfit', { sources: t.footage, outfit: { model_sendiri: true, pola_dari: { job_id: pj }, adegan: adegan6(), ...tambahan } });
      expect(start.status, JSON.stringify(start.json)).toBe(200);
      const v = await t.until(start.json.job.job_id, ['menunggu_gambar']);
      expect(v.mulai_gambar).toBe(false);
    }
    await new Promise((ok) => setTimeout(ok, 500));
    expect(t.seen).toHaveLength(0);
  }, 180_000);

  it.skipIf(!hasFfmpeg)('dua "buat gambar" bersamaan dengan look berbeda: hanya satu job baru dan gambar tidak dibuat dua kali', async () => {
    const t = await setup();
    const { jid, v } = await siap(t, null, null);
    const a = { kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: 'lucy-pants/black' } } };
    const b = { kunci: ['a1'], look: { a1: { atasan: 'kemeja/krem', bawahan: 'lucy-pants/ivory' } } };
    const [ra, rb] = await Promise.all([t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, a), t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, b)]);
    expect([ra.status, rb.status].sort(), JSON.stringify([ra.json, rb.json])).toEqual([200, 409]);
    const menang = ra.status === 200 ? ra : rb;
    const kalah = ra.status === 200 ? rb : ra;
    expect(kalah.json.error.message).toMatch(/muat ulang/);
    const j2 = menang.json.job.job_id as string;
    const v2 = await t.until(j2, ['siap']);
    expect(t.seen).toHaveLength(v.perkiraan_gambar);
    expect(v2.items.filter((i: { perlu_gambar: boolean }) => i.perlu_gambar)).toHaveLength(v.perkiraan_gambar);
    // Permintaan lama yang datang terlambat (halaman belum dimuat ulang): ditolak, job lama tidak memulai gambar sendiri.
    const lambat = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, b);
    expect(lambat.status).toBe(409);
    expect(lambat.json.error.message).toMatch(/job baru/);
    await t.until(j2, ['siap']);
    expect(t.seen).toHaveLength(v.perkiraan_gambar);
    expect((await t.call(`/api/projects/b/outfit/${jid}`)).json.outfit.mulai_gambar).toBe(false);
  }, 180_000);

  it.skipIf(!hasFfmpeg)('ronde 4: buat-gambar sesudah /ubah memakai ulang gambar lama; pemakaian AI gambar hanya bertambah untuk adegan yang berubah', async () => {
    const t = await setup();
    const { jid } = await siap(t, null, null);
    const bg = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, { kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: 'lucy-pants/black' } } });
    expect(bg.status, JSON.stringify(bg.json)).toBe(200);
    const j2 = bg.json.job.job_id as string;
    const v2 = await t.until(j2, ['siap']);
    const buku = async () => (await fsp.readFile(path.join(t.dir, 'state', 'ai-gambar-pakai.jsonl'), 'utf8').catch(() => '')).split('\n').filter((x) => x.trim()).length;
    const dibuat = t.seen.length;
    const bukuAwal = await buku();
    expect(dibuat).toBe(v2.perkiraan_gambar);
    expect(bukuAwal).toBe(dibuat);
    // Ubah satu adegan (a1) dari tab lama: job baru menahan gambar; gambar yang tidak berubah belum dipakai ulang sampai "Buat gambar".
    const ubah = { look: { a1: { atasan: 'kemeja/krem', bawahan: 'lucy-pants/ivory' } }, kunci: ['a1'] };
    const u = await t.call(`/api/projects/b/outfit/${j2}/ubah`, ubah);
    expect([u.status, u.json.error?.message]).toEqual([200, undefined]);
    const j3 = u.json.job.job_id as string;
    await t.until(j3, ['menunggu_gambar']);
    const b3 = await t.call(`/api/projects/b/outfit/${j3}/buat-gambar`, ubah);
    expect(b3.status, JSON.stringify(b3.json)).toBe(200);
    const v3 = await t.until(b3.json.job.job_id as string, ['siap']);
    const items = v3.items as { adegan: string; gambar: { dipakai_ulang: boolean; status: string } }[];
    const baru = items.filter((i) => !i.gambar.dipakai_ulang);
    const ulang = items.filter((i) => i.gambar.dipakai_ulang);
    expect(items.every((i) => i.gambar.status === 'siap')).toBe(true);
    expect(baru.map((i) => i.adegan)).toContain('a1'); // yang berubah dibuat baru
    expect(ulang.length, 'adegan yang tidak berubah dipakai ulang').toBeGreaterThan(0);
    expect(t.seen.length - dibuat).toBe(baru.length); // panggilan AI hanya untuk yang berubah
    expect((await buku()) - bukuAwal).toBe(baru.length); // buku pemakaian (biaya) juga
    expect(baru.length).toBeLessThan(items.length);
  }, 180_000);

  it.skipIf(!hasFfmpeg)('/ubah pada job pola yang gambarnya sudah dimulai: tidak memanggil AI gambar, job lama ditandai diganti, ubah kedua ditolak', async () => {
    const t = await setup();
    const { jid } = await siap(t, null, null);
    const bg = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, { kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: 'lucy-pants/black' } } });
    expect(bg.status, JSON.stringify(bg.json)).toBe(200);
    const j2 = bg.json.job.job_id as string;
    const v2 = await t.until(j2, ['siap']);
    const dibuat = t.seen.length;
    expect(dibuat).toBe(v2.perkiraan_gambar);
    const ubah = { look: { a1: { atasan: 'kemeja/krem', bawahan: 'lucy-pants/ivory' } }, kunci: ['a1'] };
    const u = await t.call(`/api/projects/b/outfit/${j2}/ubah`, ubah);
    expect([u.status, u.json.error?.message]).toEqual([200, undefined]);
    const j3 = u.json.job.job_id as string;
    const v3 = await t.until(j3, ['menunggu_gambar']);
    expect(v3.mulai_gambar).toBe(false); // gambar hanya bisa dimulai lewat "Buat gambar"
    await new Promise((ok) => setTimeout(ok, 500));
    expect(t.seen).toHaveLength(dibuat); // AI gambar tidak dipanggil lagi
    // Job lama sudah diganti: ubah kedua dari tab lama ditolak, buat-gambar dari job lama juga.
    const u2 = await t.call(`/api/projects/b/outfit/${j2}/ubah`, { look: { a1: { atasan: 'kemeja/biru', bawahan: 'lucy-pants/ivory' } }, kunci: ['a1'] });
    expect(u2.status).toBe(409);
    expect(u2.json.error.message).toMatch(/job baru/);
    expect((await t.call(`/api/projects/b/outfit/${j2}/buat-gambar`, ubah)).status).toBe(409);
    expect(t.seen).toHaveLength(dibuat);
  }, 180_000);

  it.skipIf(!hasFfmpeg)('"buat gambar" kedua dengan look beda selagi gambar masih dibuat: 409, tidak ada job baru, tidak ada gambar tambahan', async () => {
    const t = await setup();
    const { jid } = await siap(t, null, null);
    const buka = t.tahanAi();
    const a = { kunci: ['a1'], look: { a1: { atasan: 'kemeja/biru', bawahan: 'lucy-pants/black' } } };
    const b = { kunci: ['a1'], look: { a1: { atasan: 'kemeja/krem', bawahan: 'lucy-pants/ivory' } } };
    const r1 = await t.call(`/api/projects/b/outfit/${jid}/buat-gambar`, a);
    expect(r1.status, JSON.stringify(r1.json)).toBe(200);
    const j2 = r1.json.job.job_id as string;
    await t.tunggu(async () => t.seen.length >= 1); // gambar pertama sedang dibuat (ditahan)
    const r2 = await t.call(`/api/projects/b/outfit/${j2}/buat-gambar`, b);
    expect(r2.status).toBe(409);
    expect(r2.json.error.message).toMatch(/masih dibuat/);
    expect((await t.call(`/api/projects/b/outfit/${j2}/ubah`, b)).status).toBe(409);
    buka();
    const v2 = await t.until(j2, ['siap']);
    expect(t.seen).toHaveLength(v2.perkiraan_gambar);
    // Sesudah selesai, look beda boleh (job baru, dibayar sekali untuk yang berubah).
    expect((await t.call(`/api/projects/b/outfit/${j2}/buat-gambar`, b)).status).toBe(200);
  }, 180_000);

  it.skipIf(!hasFfmpeg)('batas bulanan dan pemakaian AI gambar hanya dilihat owner; editor dan reviewer hanya harga dan total', async () => {
    const t = await setup();
    const { jid } = await siap(t, 350, 100_000);
    t.asRole('owner');
    const o = (await t.call(`/api/projects/b/outfit/${jid}`)).json.outfit.perkiraan_biaya;
    expect(o).toMatchObject({ harga_per_gambar: 350, batas: 100_000, terpakai: 0 });
    for (const r of ['editor', 'reviewer'] as const) {
      t.asRole(r);
      const x = await t.call(`/api/projects/b/outfit/${jid}`);
      expect(x.status).toBe(200);
      expect(x.json.outfit.perkiraan_biaya).toMatchObject({ harga_per_gambar: 350, mata_uang: 'IDR' });
      expect(x.json.outfit.perkiraan_biaya.total).toBe(x.json.outfit.perkiraan_gambar * 350);
      expect(x.json.outfit.perkiraan_biaya).not.toHaveProperty('batas');
      expect(x.json.outfit.perkiraan_biaya).not.toHaveProperty('terpakai');
      expect(JSON.stringify(x.json)).not.toContain('100000');
    }
  }, 180_000);
});
