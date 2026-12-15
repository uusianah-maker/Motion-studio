// PK-3 Pola tersimpan per brand over HTTP: simpan dari job pola (angka dibaca server), ubah (geser ±1,
// hapus / tambah adegan), pratinjau, hapus, bertahan setelah server dinyalakan ulang, validasi masukan,
// peran (Reviewer hanya membaca), tidak ada path yang bocor.
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST, createApp } from '../src/app.js';
import { StorageService, createProject, engineJobDir, initWorkspace, loadRegistry, openWorkspace, readPolaSimpan } from '../src/core.js';
import { polaRoutes } from '../src/pola.js';
import type { Role } from '../src/roles.js';
import { apiRoutes } from '../src/routes.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

const baca = {
  schema: 'beatspot-pola-baca/1',
  video: { durasi: 23.43 },
  tempo: { bpm: 119.93 },
  ketukan_mulai: 0,
  adegan: [2, 10, 18, 26, 34, 42].map((g, i) => ({ ketukan_mulai: i === 0 ? 0 : [6, 13, 21, 29, 38][i - 1], ketukan_ganti: g, ketukan_akhir: [6, 13, 21, 29, 38, 45][i] })),
  potongan_semu: [{ id: 's1', detik: 11.67, ketukan: 22, adegan: 4 }],
};
const jd = (p: { adegan: { jalan_ketukan: number; diam_ketukan: number }[] }) => p.adegan.map((a) => `${a.jalan_ketukan}-${a.diam_ketukan}`).join(' ');

async function mulai(root?: string) {
  const dir = root ? path.dirname(root) : await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-pola-srv-'));
  if (!root) cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const wsRoot = root ?? path.join(dir, 'ws');
  const ws = root ? await openWorkspace(wsRoot) : await initWorkspace(wsRoot);
  let role: Role = 'editor';
  const app = createApp({ ws, roleOf: () => role, routes: [...apiRoutes({ tmpDir: dir }), ...polaRoutes(ws)] });
  const port = await app.listen(0);
  cleanup.push(() => app.close());
  const call = (method: string, p: string, body?: unknown) =>
    new Promise<{ status: number; json: ReturnType<typeof JSON.parse>; raw: string }>((resolve, reject) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const r = http.request(
        { host: HOST, port, path: p, method, headers: { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, ...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}) } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            resolve({ status: res.statusCode ?? 0, json: raw && (res.headers['content-type'] ?? '').includes('json') ? JSON.parse(raw) : null, raw });
          });
        },
      );
      r.on('error', reject);
      r.end(data);
    });
  return { dir, ws, wsRoot, call, asRole: (r: Role) => (role = r), app, stop: () => app.close() };
}

async function siapBahan(t: Awaited<ReturnType<typeof mulai>>, opts: { mode?: string; state?: string } = {}) {
  const svc = new StorageService(t.ws);
  const brand = (await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' })).result.brand_id as string;
  await createProject(t.ws, { project_id: 'b', name: 'Beat Spot' });
  const f = path.join(t.dir, 'kata-siapa.mp4');
  await fsp.writeFile(f, 'isi-video-contoh');
  const imp = await svc.importMedia({ sourcePath: f, scope: { kind: 'project', project_id: 'b' }, actor: 'user' });
  const job = 'AYS-20261215-001';
  const jdir = engineJobDir(t.ws, 'b', job);
  await fsp.mkdir(path.join(jdir, 'out', 'pola'), { recursive: true });
  await fsp.writeFile(path.join(jdir, 'job.json'), JSON.stringify({ schema: 'engine-job/1', job_id: job, mode: opts.mode ?? 'pola' }));
  await fsp.writeFile(path.join(jdir, 'status.json'), JSON.stringify({ schema: 'engine-status/1', state: opts.state ?? 'siap' }));
  await fsp.writeFile(path.join(jdir, 'refs.json'), JSON.stringify({ schema: 'engine-refs/1', refs: { '$sumber:contoh': { media_id: imp.media.media_id, version_id: imp.version.version_id } } }));
  await fsp.writeFile(path.join(jdir, 'out', 'pola.json'), JSON.stringify(baca));
  await fsp.writeFile(path.join(jdir, 'out', 'pola', 'sampul.jpg'), PNG);
  return { brand, job };
}

describe('PK-3 /api/beatspot-pola', () => {
  it('daftar kosong berisi pola bawaan lama; simpan dari job → ubah → pratinjau → hapus', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const awal = await t.call('GET', `/api/beatspot-pola/${brand}`);
    expect(awal.status).toBe(200);
    expect(awal.json.revision).toBe(0);
    expect(awal.json.daftar.map((d: { id: string; bawaan: boolean }) => [d.id, d.bawaan])).toEqual([['lama-444', true]]);

    // simpan: angka pola dibaca server (2-4 4-3 5-3 5-3 5-4 4-3 = 45 ketukan)
    const s = await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: { project_id: 'b', job_id: job }, nama: 'Video 24 Nov', catatan: 'kemeja + kulot', expected_revision: 0 });
    expect(s.status, s.raw).toBe(200);
    expect(s.json.id).toBe('p-video-24-nov');
    expect(s.json.revision).toBe(1);
    const item = s.json.daftar.find((d: { id: string }) => d.id === 'p-video-24-nov');
    expect(jd(item.pola)).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    expect(item).toMatchObject({ ketukan: 45, nama_sound: 'kata-siapa.mp4', bawaan: false, sampul: { media_id: expect.any(String) } });
    expect(item.adegan[0]).toMatchObject({ no: 1, ketukan_ganti: 2, ketukan_akhir: 6 });

    // pratinjau tidak menyimpan
    const h = await t.call('POST', '/api/beatspot-pola-hitung', { brand_id: brand, id: 'p-video-24-nov', ubah: { geser: [{ id: 'g1', delta: 1 }], hapus: ['a6'], tambah: 1 } });
    expect(h.status, h.raw).toBe(200);
    // g1 +1 → 3-3 ; hapus a6 → diam a5 jadi 4+7 = 11 ; tambah 1 → salinan a5 (5-11)
    expect(jd(h.json.pola)).toBe('3-3 4-3 5-3 5-3 5-11 5-11');
    expect((await t.call('GET', `/api/beatspot-pola/${brand}`)).json.revision).toBe(1);
    const hj = await t.call('POST', '/api/beatspot-pola-hitung', { dari_job: { project_id: 'b', job_id: job }, brand_id: brand, pecah: ['s1'] });
    expect(jd(hj.json.pola)).toBe('2-4 4-3 5-3 1-0 4-3 5-4 4-3');
    expect(hj.json.tanda.slice(0, 2)).toEqual([{ id: 'g1', jenis: 'ganti', adegan: 1, k: 2 }, { id: 'f1', jenis: 'batas', adegan: 1, k: 6 }]);

    // ubah: geser ±1, ganti nama
    const u = await t.call('POST', `/api/beatspot-pola/${brand}/p-video-24-nov`, { nama: 'Video 24 Nov v2', ubah: { geser: [{ id: 'g1', delta: 1 }, { id: 'f6', delta: 1 }] }, expected_revision: 1 });
    expect(u.status, u.raw).toBe(200);
    const item2 = u.json.daftar.find((d: { id: string }) => d.id === 'p-video-24-nov');
    expect(item2.nama).toBe('Video 24 Nov v2');
    expect(jd(item2.pola)).toBe('3-3 4-3 5-3 5-3 5-4 4-4');
    expect(u.json.revision).toBe(2);

    // hapus
    const del = await t.call('DELETE', `/api/beatspot-pola/${brand}/p-video-24-nov?expected_revision=2`);
    expect(del.status, del.raw).toBe(200);
    expect(del.json.daftar.map((d: { id: string }) => d.id)).toEqual(['lama-444']);
  });

  it('pola tersimpan muncul lagi sesudah server dinyalakan ulang; tidak ada path yang bocor', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const s = await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: { project_id: 'b', job_id: job }, nama: 'Tetap ada', expected_revision: 0 });
    expect(s.status, s.raw).toBe(200);
    for (const r of [s.raw, (await t.call('GET', `/api/beatspot-pola/${brand}`)).raw]) {
      expect(r).not.toContain(t.dir.replace(/\\/g, '\\\\'));
      expect(r).not.toContain(t.dir);
      expect(r).not.toMatch(/rel_path|[A-Za-z]:\\\\|SHARED_MEDIA/);
    }
    await t.stop();
    // server baru, berkas yang sama
    const t2 = await mulai(t.wsRoot);
    const lagi = await t2.call('GET', `/api/beatspot-pola/${brand}`);
    expect(lagi.status).toBe(200);
    expect(lagi.json.revision).toBe(1);
    expect(lagi.json.daftar.map((d: { id: string }) => d.id)).toEqual(['lama-444', 'p-tetap-ada']);
    expect(jd(lagi.json.daftar[1].pola)).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
  });

  it('peran: Reviewer hanya membaca (403 untuk simpan / ubah / hapus / pratinjau); Editor boleh', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const s = await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: { project_id: 'b', job_id: job }, nama: 'A', expected_revision: 0 });
    expect(s.status).toBe(200);
    t.asRole('reviewer');
    expect((await t.call('GET', `/api/beatspot-pola/${brand}`)).status).toBe(200);
    expect((await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: { project_id: 'b', job_id: job }, nama: 'B', expected_revision: 1 })).status).toBe(403);
    expect((await t.call('POST', `/api/beatspot-pola/${brand}/p-a`, { nama: 'Z', expected_revision: 1 })).status).toBe(403);
    expect((await t.call('DELETE', `/api/beatspot-pola/${brand}/p-a?expected_revision=1`)).status).toBe(403);
    expect((await t.call('POST', '/api/beatspot-pola-hitung', { brand_id: brand, id: 'p-a' })).status).toBe(403);
    t.asRole('editor');
    expect((await t.call('GET', `/api/beatspot-pola/${brand}`)).json.daftar).toHaveLength(2); // tidak berubah oleh reviewer
    expect((await t.call('POST', `/api/beatspot-pola/${brand}/p-a`, { nama: 'Z', expected_revision: 1 })).status).toBe(200);
    t.asRole('owner');
    expect((await t.call('DELETE', `/api/beatspot-pola/${brand}/p-a?expected_revision=2`)).status).toBe(200);
  });

  it('validasi masukan: field asing, angka pola dari browser, revisi, job salah, ubahan tak sah', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const dj = { project_id: 'b', job_id: job };
    const ok = { dari_job: dj, nama: 'A', expected_revision: 0 };
    const st = async (body: unknown) => (await t.call('POST', `/api/beatspot-pola/${brand}`, body)).status;
    // browser tidak boleh mengirim angka pola
    expect(await st({ ...ok, pola: { schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: 120, ketukan_mulai: 0, adegan: [] } })).toBe(400);
    expect(await st({ ...ok, extra: 1 })).toBe(400);
    expect(await st({ nama: 'A', expected_revision: 0 })).toBe(400); // tanpa dari_job
    expect(await st({ ...ok, dari_job: 'x' })).toBe(400);
    expect(await st({ ...ok, dari_job: { ...dj, x: 1 } })).toBe(400);
    expect(await st({ ...ok, expected_revision: undefined })).toBe(400);
    expect(await st({ ...ok, expected_revision: '0' })).toBe(400);
    expect(await st({ ...ok, expected_revision: -1 })).toBe(400);
    expect(await st({ ...ok, pecah: 's1' })).toBe(400);
    expect(await st({ ...ok, pecah: ['../x'] })).toBe(400);
    expect(await st({ ...ok, ubah: { tambah: 9 } })).toBe(422);
    expect(await st({ ...ok, ubah: { geser: [{ id: 'g1', delta: 5 }] } })).toBe(422);
    expect(await st({ ...ok, ubah: { x: 1 } })).toBe(422);
    expect(await st({ ...ok, ubah: { hapus: ['a99'] } })).toBe(422);
    expect(await st({ ...ok, pecah: ['s9'] })).toBe(422);
    expect(await st({ ...ok, nama: '' })).toBe(422);
    expect(await st({ ...ok, nama: 'x'.repeat(61) })).toBe(422);
    expect(await st({ ...ok, dari_job: { project_id: 'b', job_id: '../../x' } })).toBe(422);
    expect(await st({ ...ok, dari_job: { project_id: 'b', job_id: 'AYS-20261215-777' } })).toBe(404);
    expect(await st({ ...ok, dari_job: { project_id: 'zz', job_id: job } })).toBe(404);
    expect((await t.call('POST', `/api/beatspot-pola/b-tidakada`, ok)).status).toBe(404);
    // semua yang ditolak tidak meninggalkan apa-apa
    expect((await t.call('GET', `/api/beatspot-pola/${brand}`)).json.daftar).toHaveLength(1);
    // yang benar lalu bentrok revisi / nama
    expect(await st(ok)).toBe(200);
    expect(await st({ ...ok, nama: 'B' })).toBe(409); // revisi 0 sudah usang
    expect(await st({ ...ok, nama: 'a', expected_revision: 1 })).toBe(422); // nama kembar
    expect((await t.call('POST', `/api/beatspot-pola/${brand}/p-a`, { nama: 'Z' })).status).toBe(400); // tanpa expected_revision
    expect((await t.call('POST', `/api/beatspot-pola/${brand}/p-a`, { nama: 'Z', expected_revision: 0 })).status).toBe(409);
    expect((await t.call('POST', `/api/beatspot-pola/${brand}/p-a`, { pola: {}, expected_revision: 1 })).status).toBe(400);
    expect((await t.call('POST', `/api/beatspot-pola/${brand}/p-tidak`, { nama: 'Z', expected_revision: 1 })).status).toBe(404);
    expect((await t.call('DELETE', `/api/beatspot-pola/${brand}/p-a`)).status).toBe(400);
    expect((await t.call('DELETE', `/api/beatspot-pola/${brand}/p-a?expected_revision=x`)).status).toBe(400);
    expect((await t.call('DELETE', `/api/beatspot-pola/${brand}/p-a?expected_revision=0`)).status).toBe(409);
    expect((await t.call('DELETE', `/api/beatspot-pola/${brand}/lama-444?expected_revision=1`)).status).toBe(422);
    expect((await t.call('POST', `/api/beatspot-pola/${brand}/lama-444`, { nama: 'x', expected_revision: 1 })).status).toBe(422);
    // pratinjau
    const h = (body: unknown) => t.call('POST', '/api/beatspot-pola-hitung', body).then((r) => r.status);
    expect(await h({})).toBe(400);
    expect(await h({ dari_job: dj, brand_id: brand, id: 'p-a' })).toBe(400);
    expect(await h({ brand_id: brand, id: 'p-a', pecah: ['s1'] })).toBe(400);
    expect(await h({ brand_id: brand, id: 'p-a', ubah: { hapus: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'] } })).toBe(422);
    expect(await h({ brand_id: brand, id: 'lama-444' })).toBe(422);
    expect(await h({ brand_id: brand, id: 'p-a' })).toBe(200);
  });

  it('ronde 2: video contoh milik brand lain ditolak 422 (simpan dan pratinjau); permintaan yang ditolak tidak meninggalkan salinan media', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const lain = (await new StorageService(t.ws).createBrand({ kit: { name: 'ALN Store', kode: 'ALN' }, actor: 'user' })).result.brand_id as string;
    const dj = { project_id: 'b', job_id: job };
    const bersama = async () => Object.values((await loadRegistry(t.ws)).media).filter((m) => m.scope.kind === 'shared').length;
    const awal = await bersama();
    const salah = await t.call('POST', `/api/beatspot-pola/${lain}`, { dari_job: dj, nama: 'Curian', expected_revision: 0 });
    expect(salah.status, salah.raw).toBe(422);
    expect(salah.json.error.message).toMatch(/milik brand lain/);
    expect((await t.call('GET', `/api/beatspot-pola/${lain}`)).json.daftar).toHaveLength(1); // hanya pola bawaan
    // pratinjau dengan brand tujuan: brand lain ditolak, brand sendiri jalan
    expect((await t.call('POST', '/api/beatspot-pola-hitung', { dari_job: dj })).status).toBe(400); // tanpa brand_id: tidak boleh (celah baca lintas brand)
    expect((await t.call('POST', '/api/beatspot-pola-hitung', { dari_job: dj, brand_id: lain })).status).toBe(422);
    expect((await t.call('POST', '/api/beatspot-pola-hitung', { dari_job: dj, brand_id: brand })).status).toBe(200);
    // ditolak karena nama kosong / revisi salah: jumlah media bersama tetap
    expect((await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: '', expected_revision: 0 })).status).toBe(422);
    expect((await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Ok', expected_revision: 7 })).status).toBe(409);
    expect(await bersama()).toBe(awal);
    // yang benar menambah (sound + sampul)
    expect((await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Ok', expected_revision: 0 })).status).toBe(200);
    expect(await bersama()).toBeGreaterThan(awal);
  });

  it('ronde 4: dua simpan bersamaan (revisi atau nama sama) tidak meninggalkan salinan media bersama tanpa pemilik', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const dj = { project_id: 'b', job_id: job };
    const bersamaIds = async () => Object.values((await loadRegistry(t.ws)).media).filter((m) => m.scope.kind === 'shared').map((m) => m.media_id).sort();
    expect(await bersamaIds()).toEqual([]);
    for (const [nama1, nama2] of [['Kembar', 'Kembar'], ['Satu', 'Dua']] as const) {
      const rev = (await t.call('GET', `/api/beatspot-pola/${brand}`)).json.revision as number;
      const [a, b] = await Promise.all([
        t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: nama1, expected_revision: rev }),
        t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: nama2, expected_revision: rev }),
      ]);
      expect([a.status, b.status].sort(), `${a.raw} | ${b.raw}`).toEqual([200, expect.any(Number)]);
      expect([a.status, b.status].filter((x) => x === 200)).toHaveLength(1); // yang kedua ditolak (revisi / nama)
      // semua media bersama dimiliki sebuah pola tersimpan (sound + sampul): tidak ada yatim
      const dipakai = new Set<string>();
      for (const e of (await readPolaSimpan(t.ws, brand)).pola) {
        dipakai.add(e.sound.media_id);
        if (e.sampul) dipakai.add(e.sampul.media_id);
      }
      expect((await bersamaIds()).filter((id) => !dipakai.has(id)), 'media bersama tanpa pemilik').toEqual([]);
    }
  });

  it('ronde 6: simpan bersamaan dengan ubah atau hapus pola lain tidak meninggalkan salinan media tanpa pemilik', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const dj = { project_id: 'b', job_id: job };
    const bersamaIds = async () => Object.values((await loadRegistry(t.ws)).media).filter((m) => m.scope.kind === 'shared').map((m) => m.media_id).sort();
    const pertama = await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Dasar', expected_revision: 0 });
    expect(pertama.status, pertama.raw).toBe(200);
    const id = pertama.json.id as string;
    const cekYatim = async (ket: string) => {
      const dipakai = new Set<string>();
      for (const e of (await readPolaSimpan(t.ws, brand)).pola) {
        dipakai.add(e.sound.media_id);
        if (e.sampul) dipakai.add(e.sampul.media_id);
      }
      expect((await bersamaIds()).filter((x) => !dipakai.has(x)), `${ket}: media bersama tanpa pemilik`).toEqual([]);
    };
    // simpan + ubah nama (revisi sama): salah satu menang, yang lain ditolak, tidak ada yatim
    let rev = (await t.call('GET', `/api/beatspot-pola/${brand}`)).json.revision as number;
    const [s1, u1] = await Promise.all([
      t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Baru Satu', expected_revision: rev }),
      t.call('POST', `/api/beatspot-pola/${brand}/${id}`, { nama: 'Dasar Ganti', expected_revision: rev }),
    ]);
    expect([s1.status, u1.status].filter((x) => x === 200), `${s1.raw} | ${u1.raw}`).toHaveLength(1);
    await cekYatim('simpan+ubah');
    // simpan + hapus (revisi sama)
    rev = (await t.call('GET', `/api/beatspot-pola/${brand}`)).json.revision as number;
    const daftar = (await readPolaSimpan(t.ws, brand)).pola;
    const [s2, h2] = await Promise.all([
      t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Baru Dua', expected_revision: rev }),
      t.call('DELETE', `/api/beatspot-pola/${brand}/${daftar[0]!.id}?expected_revision=${rev}`),
    ]);
    expect([s2.status, h2.status].filter((x) => x === 200), `${s2.raw} | ${h2.raw}`).toHaveLength(1);
    await cekYatim('simpan+hapus');
  });

  it('job yang bukan pembacaan video contoh atau belum selesai ditolak', async () => {
    const a = await mulai();
    const ba = await siapBahan(a, { mode: 'outfit' });
    expect((await a.call('POST', `/api/beatspot-pola/${ba.brand}`, { dari_job: { project_id: 'b', job_id: ba.job }, nama: 'A', expected_revision: 0 })).status).toBe(422);
    const b = await mulai();
    const bb = await siapBahan(b, { state: 'berjalan' });
    expect((await b.call('POST', `/api/beatspot-pola/${bb.brand}`, { dari_job: { project_id: 'b', job_id: bb.job }, nama: 'A', expected_revision: 0 })).status).toBe(422);
  });
  it('PK-5: simpan dengan pakai_pilihan menyimpan pola AKHIR (pilihan tim), bukan hasil sistem mentah', async () => {
    const t = await mulai();
    const { brand, job } = await siapBahan(t);
    const dj = { project_id: 'b', job_id: job };
    // Tampilan job butuh status mesin yang lengkap (mode pola, selesai).
    await fsp.writeFile(path.join(engineJobDir(t.ws, 'b', job), 'status.json'), JSON.stringify({ schema: 'engine-status/1', job_id: job, project_id: 'b', mode: 'pola', state: 'siap', tahap: 'selesai', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: 2, exit_code: 0, alasan: null, lease_id: null }));
    const lengkap = { ...baca, tempo: { bpm: 119.93, detik_per_ketukan: 0.5003, ketukan_pertama: 0.54, ketukan: Array.from({ length: 60 }, (_, i) => Math.round((0.54 + i * 0.5003) * 1000) / 1000) }, ketukan_akhir: 45, adegan: baca.adegan.map((a) => ({ ...a, mulai: (a.ketukan_mulai ?? 0) * 0.5, ganti: (a.ketukan_ganti ?? 0) * 0.5, akhir: (a.ketukan_akhir ?? 0) * 0.5 })), titik: [] };
    await fsp.writeFile(path.join(engineJobDir(t.ws, 'b', job), 'out', 'pola.json'), JSON.stringify(lengkap));
    // Tanpa pilihan: potongan semu s1 bawaannya satu adegan (ikut AI), sama dengan hasil sistem.
    const biasa = await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Biasa', pakai_pilihan: true, expected_revision: 0 });
    expect(biasa.status, biasa.raw).toBe(200);
    expect(jd(biasa.json.daftar.find((d: { id: string }) => d.id === biasa.json.id).pola)).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    // Tim memilih memecah s1 dan menggeser g1 +1: pola tersimpan ikut pilihan itu.
    const v = await t.call('GET', `/api/projects/b/pola/${job}`);
    expect(v.status, v.raw).toBe(200);
    const p = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { s1: 'sistem' }, geser: { g1: 1 }, expected_revisi: v.json.pola.revisi });
    expect(p.status, p.raw).toBe(200);
    expect(p.json.pola.tim).toMatchObject({ pilihan: { s1: 'sistem' }, geser: { g1: 1 }, hapus: [], tambah: 0 });
    const mentah = await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Mentah', expected_revision: 1 });
    expect(jd(mentah.json.daftar.find((d: { id: string }) => d.id === mentah.json.id).pola)).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    const pilihan = await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'Pilihan tim', pakai_pilihan: true, expected_revision: 2 });
    expect(pilihan.status, pilihan.raw).toBe(200);
    expect(jd(pilihan.json.daftar.find((d: { id: string }) => d.id === pilihan.json.id).pola)).toBe('3-3 4-3 5-3 1-0 4-3 5-4 4-3');
    // Masukan salah.
    expect((await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'X', pakai_pilihan: 'ya', expected_revision: 3 })).status).toBe(400);
    expect((await t.call('POST', `/api/beatspot-pola/${brand}`, { dari_job: dj, nama: 'X', pakai_pilihan: true, pecah: ['s1'], expected_revision: 3 })).status).toBe(400);
  });
});
