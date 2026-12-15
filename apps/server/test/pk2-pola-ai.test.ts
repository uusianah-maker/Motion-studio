// PK-2 AI pemeriksa video contoh over HTTP, dengan AI PALSU (tidak ada panggilan API berbayar):
// mesin palsu membaca video contoh -> AI memeriksa gambar kecil -> banding sistem vs AI
// (sepakat hijau, beda kuning, AI mati / gagal / batas biaya habis = abu, alur tetap jalan),
// biaya tercatat, periksa ulang maksimal 2 kali, dan kunci AI tidak pernah keluar.
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeAi, startFakeAi } from '../../../scripts/fake-ai.mjs';
import { createPolaAi } from '../src/ai/polaAi.js';
import { openSpendGate } from '../src/ai/budget.js';
import { createRouter } from '../src/ai/router.js';
import { type AiStore, openAiStore } from '../src/ai/store.js';
import { HOST, createApp } from '../src/app.js';
import { createCopilot } from '../src/copilot.js';
import { type EngineConfig, StorageService, createProject, engineJobDir, initWorkspace, readAudit } from '../src/core.js';
import { createEngine } from '../src/engine.js';
import { createPola, tanpaAngkaBiaya } from '../src/pola.js';
import type { Role } from '../src/roles.js';
import { apiRoutes } from '../src/routes.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'fake-engine.mjs');
const KEY = 'sk-ant-PK2-RAHASIA-7f3a9c1d2b';
const PRICES = { input_per_mtok: 4, output_per_mtok: 20, per_audio_minute: 0 };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

const gDetik = [1.47, 5.43, 9.47, 13.4, 17.43, 21.5];
const fDetik = [3.7, 7.2, 10.9, 15.07, 19.73];
const SPB = 0.5003;
/** Jawaban AI yang sama dengan sistem (potongan semu tidak disebut). */
const aiSama = () => ({
  ganti_baju: gDetik.map((detik) => ({ detik, alasan: 'baju berubah, gambar berhenti' })),
  ganti_footage: fDetik.map((detik) => ({ detik, alasan: 'orang dan tempat berbeda' })),
  potongan_semu: [] as { detik: number; alasan: string }[],
  diam: [{ dari: 1.47, sampai: 3.7 }],
  catatan: '',
});
const anthropicReply = (text: string, usage = { input_tokens: 9000, output_tokens: 400 }) => ({ status: 200, headers: { 'request-id': 'req_x' }, body: { id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage } });

interface Opts {
  koneksi?: boolean | 'openai' | 'gemini';
  /** Koneksi planner kedua di penyedia lain (OpenAI; failover hanya pindah ke penyedia berbeda), untuk uji failover. */
  kedua?: boolean;
  budget?: { daily_usd: number; monthly_usd: number; per_request_usd: number };
}
async function setup(opts: Opts = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-pola-ai-'));
  cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const fake: FakeAi = await startFakeAi();
  cleanup.push(() => fake.close());
  fake.state.usage = { input: 9000, output: 400 };
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const svc = new StorageService(ws);
  await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' });
  await createProject(ws, { project_id: 'b', name: 'Beat Spot' });
  const f = path.join(dir, 'contoh.mp4');
  await fsp.writeFile(f, 'isi-video-contoh');
  const imp = await svc.importMedia({ sourcePath: f, scope: { kind: 'project', project_id: 'b' }, actor: 'user' });
  const sources = [{ kunci: '$sumber:contoh', ref: { media_id: imp.media.media_id, version_id: imp.version.version_id } }];
  const stateDir = path.join(dir, 'state');
  const store: AiStore = await openAiStore(stateDir, '22'.repeat(32));
  if (opts.budget) await store.setSettings({ ...store.settings(), budget: opts.budget });
  const provider = opts.koneksi === 'openai' ? 'openai' : opts.koneksi === 'gemini' ? 'gemini' : 'anthropic';
  if (opts.koneksi !== false) await store.add({ provider, label: 'Copilot palsu', model: 'model-uji', capabilities: ['planner'], base_url: fake.url, priority: 1, enabled: true, prices: PRICES, api_key: KEY });
  if (opts.kedua) await store.add({ provider: 'openai', label: 'Copilot cadangan', model: 'model-cadangan', capabilities: ['planner'], base_url: fake.url, priority: 2, enabled: true, prices: PRICES, api_key: KEY });
  const ledger = await openSpendGate({ ws, store, stateDir });
  const router = createRouter({ ws, store, gate: ledger.gate, sleep: async () => undefined });
  let role: Role = 'owner'; // biaya AI hanya terlihat owner (rute pola menyaring biaya untuk peran lain); tes peran memakai asRole
  const copilot = createCopilot(ws);
  let settled: (s: Parameters<NonNullable<Parameters<typeof createEngine>[1]['onSettled']>>[0]) => void = () => undefined;
  const config: EngineConfig = { root: path.join(dir, 'engine'), command: process.execPath, script: FAKE, timeout_ms: 60_000 };
  await fsp.mkdir(config.root, { recursive: true });
  const engine = createEngine(ws, { copilot, config, onSettled: (s) => settled(s) });
  const errors: unknown[] = [];
  const pola = createPola(ws, { engine: { enqueue: engine.enqueue, tersedia: true }, ai: createPolaAi(store, router), onError: (e) => errors.push(e) });
  settled = pola.onSettled;
  const app = createApp({ ws, roleOf: () => role, routes: [...apiRoutes({ tmpDir: dir }), ...copilot.routes, ...engine.routes, ...pola.routes] });
  const port = await app.listen(0);
  cleanup.push(async () => {
    await pola.idle();
    await engine.stopAll();
    await app.close();
  });
  /** Semua isi respons API dikumpulkan: kunci tidak boleh ada di sana. */
  const respons: string[] = [];
  const call = (m: string, p: string, body?: unknown) =>
    new Promise<{ status: number; json: ReturnType<typeof JSON.parse>; bytes: number; type: string }>((resolve, reject) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const r = http.request({ host: HOST, port, path: p, method: m, headers: { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, ...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const b = Buffer.concat(chunks);
          const type = String(res.headers['content-type'] ?? '');
          if (type.includes('json')) respons.push(b.toString('utf8'));
          resolve({ status: res.statusCode ?? 0, json: type.includes('json') ? JSON.parse(b.toString('utf8') || 'null') : null, bytes: b.length, type });
        });
      });
      r.on('error', reject);
      r.end(data);
    });
  const lihat = (job: string) => call('GET', `/api/projects/b/pola/${job}`);
  /** Tunggu sampai job mesin selesai dan status AI salah satu dari `want`. */
  const tunggu = async (job: string, want: string[]) => {
    for (let i = 0; i < 400; i++) {
      const r = await lihat(job);
      if (r.status === 200 && r.json.pola.job.state === 'siap' && want.includes(r.json.pola.ai.status)) return r.json.pola;
      if (r.status === 200 && ['gagal', 'ditolak'].includes(r.json.pola.job.state)) throw new Error(`job ${r.json.pola.job.state}: ${r.json.pola.job.alasan}`);
      await new Promise((ok) => setTimeout(ok, 25));
    }
    throw new Error('tidak selesai');
  };
  const mulai = async (extra: Record<string, unknown> = {}) => {
    const r = await call('POST', '/api/projects/b/pola', { sources, ...extra });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.job.job_id as string;
  };
  return { dir, ws, fake, store, ledger, call, lihat, tunggu, mulai, pola, errors, respons, asRole: (r: Role) => (role = r), stateDir, sources };
}

type T = Awaited<ReturnType<typeof setup>>;
const ids = (g: { id: string; status: string; warna: string; bawaan: string }[]) => Object.fromEntries(g.map((b) => [b.id, `${b.status}/${b.warna}/${b.bawaan}`]));

/** Kunci tidak boleh ada di berkas job mana pun, audit, buku biaya, maupun respons API. */
async function pastikanKunciTidakBocor(t: T, job: string) {
  const baca = async (d: string): Promise<string[]> => {
    const out: string[] = [];
    for (const e of await fsp.readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) out.push(...(await baca(p)));
      else if (!/\.(jpg|mp4)$/.test(e.name)) out.push(await fsp.readFile(p, 'utf8'));
    }
    return out;
  };
  const berkas = await baca(engineJobDir(t.ws, 'b', job));
  expect(berkas.length).toBeGreaterThan(4);
  for (const isi of berkas) expect(isi).not.toContain('RAHASIA');
  expect(JSON.stringify(await readAudit(t.ws))).not.toContain('RAHASIA');
  await t.ledger.flush();
  expect(await fsp.readFile(t.ledger.file, 'utf8').catch(() => '')).not.toContain('RAHASIA');
  for (const r of t.respons) expect(r).not.toContain('RAHASIA');
  // log server (galat yang ditangkap onError, yang di produksi ke stderr) juga bersih
  expect(JSON.stringify(t.errors.map((e) => (e instanceof Error ? `${e.name}: ${e.message}\n${e.stack ?? ''}` : String(e))))).not.toContain('RAHASIA');
  // dan memang terkirim ke penyedia (di header), bukan hilang
  expect(t.fake.state.requests.some((r) => JSON.stringify(r.headers).includes('RAHASIA'))).toBe(true);
}

describe('PK-2 AI pemeriksa: sepakat', () => {
  it('mesin membaca, AI memeriksa gambar kecil, sepakat = hijau; gambar terkirim, biaya tercatat, kunci aman', async () => {
    const t = await setup();
    t.fake.state.planJson = aiSama();
    const job = await t.mulai();
    const v = await t.tunggu(job, ['selesai']);
    expect(v.ai).toMatchObject({ status: 'selesai', alasan: null, provider: 'anthropic', model: 'model-uji', percobaan: 1, sisa_periksa: 2, sisa_ulang: 2, gambar_dibuang: 0, terlihat_sampai: null, pesan: null });
    expect(v.gabungan.terlihat_sampai).toBeNull();
    expect(v.ai.biaya_usd).toBeCloseTo((9000 * 4 + 400 * 20) / 1e6, 6);
    const r = ids(v.gabungan.butir);
    for (const id of ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'f1', 'f2', 'f3', 'f4', 'f5']) expect(r[id], id).toBe('sepakat/hijau/sistem');
    expect(r.s1).toBe('hanya_sistem/kuning/ai'); // potongan semu: AI tidak mendukung -> satu adegan (ikut AI), tim boleh memilih
    expect(v.gabungan.teks).toBe('Sepakat di 6 titik ganti baju · 1 potongan lain perlu dipilih');
    expect(v.sah).toBe(true);
    expect(v.pola_akhir.adegan.map((a: { jalan_ketukan: number; diam_ketukan: number }) => `${a.jalan_ketukan}-${a.diam_ketukan}`).join(' ')).toBe('2-4 4-3 5-3 5-3 5-4 4-3');
    expect(v.adegan).toHaveLength(6);
    expect(v.adegan[0].gambar).toEqual({ sebelum: 'titik_g1_sebelum', sesudah: 'titik_g1_sesudah' });

    // Yang sampai ke penyedia: gambar kecil (lembar kontak + lembar titik) dalam format Anthropic, tanpa path lokal.
    const req = t.fake.state.requests.filter((x) => x.key === 'anthropic.messages');
    expect(req).toHaveLength(1);
    const content = (req[0]!.body as { messages: { content: unknown }[] }).messages[0]!.content as { type: string; source?: { type: string; media_type: string; data: string }; text?: string }[];
    const gambar = content.filter((c) => c.type === 'image');
    expect(gambar).toHaveLength(5); // lembar_01..04 + lembar_titik
    expect(gambar[0]!.source).toMatchObject({ type: 'base64', media_type: 'image/jpeg' });
    expect(content[content.length - 1]!.type).toBe('text');
    const teks = content[content.length - 1]!.text!;
    expect(teks).not.toMatch(/[A-Za-z]:[\\/]|\\\\|VIBECODING|motion-/);
    expect(JSON.parse(teks).hasil_sistem.ganti_baju).toHaveLength(6);
    expect(req[0]!.headers['x-api-key']).toBe(KEY);
    expect(JSON.stringify(req[0]!.body)).not.toContain('RAHASIA');

    // Biaya tercatat seperti fitur AI lain (buku biaya + audit ai.call, tanpa isi permintaan).
    await t.ledger.flush();
    const sum = t.ledger.summary();
    expect(sum.month.calls).toBe(1);
    expect(sum.recent[0]).toMatchObject({ capability: 'planner', project_id: 'b', outcome: 'ok', input_tokens: 9000, output_tokens: 400 });
    expect((await readAudit(t.ws, (e) => e.op === 'ai.call')).length).toBe(1);
    await pastikanKunciTidakBocor(t, job);
    expect(t.errors).toEqual([]);
  });
});

describe('PK-2 AI pemeriksa: beda pendapat', () => {
  it('beda 2 ketukan = kuning (bawaan sistem); tim memilih AI -> pola berubah; revisi bentrok 409; pilihan tidak sah 422', async () => {
    const t = await setup();
    const ai = aiSama();
    ai.ganti_baju[1] = { detik: 5.43 + 2 * SPB, alasan: 'baju berubah agak lambat' };
    ai.ganti_baju[0] = { detik: 1.47 + SPB, alasan: 'satu ketukan saja' }; // masih sepakat
    t.fake.state.planJson = ai;
    const job = await t.mulai();
    const v = await t.tunggu(job, ['selesai']);
    const r = ids(v.gabungan.butir);
    expect(r.g1).toBe('sepakat/hijau/sistem');
    expect(r.g2).toBe('beda_waktu/kuning/sistem');
    expect(v.gabungan.ringkasan).toEqual({ sepakat: 5, perlu_dipilih: 2, total_titik_ganti: 6 });
    expect(v.pola_akhir.adegan[1]).toMatchObject({ jalan_ketukan: 4, diam_ketukan: 3 });

    const dipilih = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { g2: 'ai', s1: 'sistem' }, expected_revisi: v.revisi });
    expect(dipilih.status, JSON.stringify(dipilih.json)).toBe(200);
    const p = dipilih.json.pola;
    expect(p.pola_akhir.adegan[1]).toMatchObject({ jalan_ketukan: 6, diam_ketukan: 1 });
    expect(p.pola_akhir.adegan).toHaveLength(7); // potongan semu dipecah
    expect(p.revisi).toBe(v.revisi + 1);

    // revisi lama -> 409, tidak ada yang berubah
    const lama = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { g2: 'sistem' }, expected_revisi: v.revisi });
    expect(lama.status).toBe(409);
    expect((await t.lihat(job)).json.pola.pola_akhir.adegan).toHaveLength(7);
    // id asing / nilai asing / kunci asing / hapus adegan yang tidak ada
    const rev = p.revisi as number;
    expect((await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { g99: 'ai' }, expected_revisi: rev })).status).toBe(422);
    expect((await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { g2: 'lain' }, expected_revisi: rev })).status).toBe(400);
    expect((await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { path: 'C:/x', expected_revisi: rev })).status).toBe(400);
    expect((await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { hapus: ['a99'], expected_revisi: rev })).status).toBe(422);
    const sah = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { geser: { g1: 1 }, tambah: 1, expected_revisi: rev });
    expect(sah.status, JSON.stringify(sah.json)).toBe(200);
    expect(sah.json.pola.pola_akhir.adegan[0]).toMatchObject({ jalan_ketukan: 3, diam_ketukan: 3 });
    expect(sah.json.pola.pola_akhir.adegan).toHaveLength(8);
  });

  it('titik yang hanya dilihat AI = kuning (hanya_ai), tidak dipakai kecuali dipilih; yang hanya dilihat sistem = kuning', async () => {
    const t = await setup();
    const ai = aiSama();
    ai.ganti_footage.push({ detik: 4.9, alasan: 'orang lain muncul' }); // jauh dari semua titik f dan potongan semu
    ai.ganti_baju.splice(3, 1); // AI tidak melihat g4
    t.fake.state.planJson = ai;
    const v = await t.tunggu(await t.mulai(), ['selesai']);
    const r = ids(v.gabungan.butir);
    expect(r.g4).toBe('hanya_sistem/kuning/sistem');
    const aiOnly = v.gabungan.butir.filter((b: { status: string }) => b.status === 'hanya_ai');
    expect(aiOnly).toHaveLength(1);
    expect(aiOnly[0]).toMatchObject({ jenis: 'ganti_footage', warna: 'kuning', bawaan: 'sistem', sistem: null });
    expect(v.pola_akhir.adegan).toHaveLength(6); // bawaan = hasil sistem
  });
});

type Tampil = { gabungan: { butir: { warna: string }[]; teks: string; ai_aktif: boolean }; ai: { pesan: string }; sah: boolean; pola_akhir: { adegan: unknown[] } };
describe('PK-2 AI pemeriksa: AI mati, gagal, jawaban rusak, batas biaya habis (alur tetap jalan)', () => {
  const alurJalan = async (t: T, v: Tampil, job: string) => {
    expect(v.gabungan.ai_aktif).toBe(false);
    expect(v.gabungan.butir.every((b) => b.warna === 'abu')).toBe(true);
    expect(v.ai.pesan).toMatch(/^AI tidak memeriksa/);
    expect(v.sah).toBe(true);
    expect(v.pola_akhir.adegan).toHaveLength(6);
    // tim tetap bisa memilih dan melanjutkan
    const rev = (await t.lihat(job)).json.pola.revisi as number;
    expect((await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { geser: { g1: 1 }, expected_revisi: rev })).status).toBe(200);
  };

  it('belum ada koneksi AI -> status mati + pesan, tidak ada panggilan', async () => {
    const t = await setup({ koneksi: false });
    const job = await t.mulai();
    const v = await t.tunggu(job, ['mati']);
    expect(v.ai.alasan).toMatch(/Belum ada koneksi AI/);
    expect(v.ai.percobaan).toBe(0);
    await alurJalan(t, v, job);
    expect(t.fake.state.requests).toHaveLength(0);
    // periksa manual tanpa koneksi: 503 jelas
    expect((await t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {})).status).toBe(503);
  });

  it('tim mematikan AI (ai:false) -> tidak pernah memanggil AI', async () => {
    const t = await setup();
    const job = await t.mulai({ ai: false });
    const v = await t.tunggu(job, ['mati']);
    expect(v.ai.alasan).toBe('dimatikan tim');
    await alurJalan(t, v, job);
    await t.pola.idle();
    expect(t.fake.state.requests).toHaveLength(0);
  });

  it('penyedia error terus (500) -> gagal setelah percobaan ulang, alur jalan; lalu periksa ulang berhasil', async () => {
    const t = await setup();
    t.fake.queue('anthropic.messages', ...Array.from({ length: 3 }, () => ({ status: 500, body: { error: { type: 'api_error', message: 'kunci sk-ant-PK2-RAHASIA-7f3a9c1d2b salah' } } })));
    const job = await t.mulai();
    const v = await t.tunggu(job, ['gagal']);
    expect(v.ai.alasan).toMatch(/Semua koneksi AI gagal/);
    expect(v.ai.alasan).not.toContain('RAHASIA');
    expect(v.ai.alasan).not.toMatch(/[A-Za-z]:[\\/]/);
    expect(t.fake.count('anthropic.messages')).toBe(3);
    // Biaya di job = jumlah biaya di buku biaya (panggilan gagal yang mungkin tertagih ikut dihitung).
    await t.ledger.flush();
    expect(t.ledger.summary().month.usd).toBeGreaterThan(0);
    expect(v.ai.biaya_usd).toBeCloseTo(t.ledger.summary().month.usd, 6);
    await alurJalan(t, v, job);
    // periksa ulang (sekarang penyedia normal; jeda sesudah gagal dilewati)
    await t.store.update(t.store.connections()[0]!.connection_id, { cooldown_until: 0, status: 'ok' });
    t.fake.state.planJson = aiSama();
    const ulang = await t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {});
    expect(ulang.status, JSON.stringify(ulang.json)).toBe(200);
    expect(ulang.json.pola.ai.status).toBe('memeriksa');
    const ok = await t.tunggu(job, ['selesai']);
    expect(ok.ai.percobaan).toBe(2);
    expect(ok.gabungan.ai_aktif).toBe(true);
    expect(ok.gabungan.ringkasan.sepakat).toBe(6);
    await pastikanKunciTidakBocor(t, job);
  });

  it('kunci ditolak (401) -> gagal "perlu tindakan admin"; jawaban bukan JSON -> gagal tetapi biaya tetap tercatat', async () => {
    const a = await setup();
    a.fake.queue('anthropic.messages', { status: 401, body: { error: { type: 'authentication_error' } } });
    const ja = await a.mulai();
    const va = await a.tunggu(ja, ['gagal']);
    expect(va.ai.alasan).toMatch(/API key ditolak/);
    expect(a.fake.count('anthropic.messages')).toBe(1);

    const b = await setup();
    b.fake.queue('anthropic.messages', anthropicReply('Maaf, saya tidak bisa membaca gambarnya.'));
    const jb = await b.mulai();
    const vb = await b.tunggu(jb, ['gagal']);
    expect(vb.ai.alasan).toMatch(/jawaban AI tidak bisa dipakai/);
    expect(vb.ai.biaya_usd).toBeGreaterThan(0);
    await b.ledger.flush();
    expect(b.ledger.summary().month.usd).toBeGreaterThan(0); // biaya tetap tercatat di buku biaya
    await alurJalan(b, vb, jb);

    const c = await setup();
    c.fake.queue('anthropic.messages', anthropicReply(JSON.stringify({ catatan: 'tidak ada daftar' })));
    const vc = await c.tunggu(await c.mulai(), ['gagal']);
    expect(vc.ai.alasan).toMatch(/jawaban AI tidak bisa dipakai/);
  });

  it('batas biaya habis -> ditolak SEBELUM memanggil, status gagal "batas biaya AI", percobaan tidak terpakai', async () => {
    const t = await setup({ budget: { daily_usd: 0, monthly_usd: 0, per_request_usd: 0 } });
    const job = await t.mulai();
    const v = await t.tunggu(job, ['gagal']);
    expect(v.ai.alasan).toBe('batas biaya AI tercapai, hubungi owner');
    expect(v.ai.percobaan).toBe(0);
    expect(v.ai.sisa_periksa).toBe(3);
    expect(v.ai.sisa_ulang).toBe(2); // "periksa ulang" paling banyak 2 kali, walau belum ada pemeriksaan sama sekali
    expect(t.fake.state.requests).toHaveLength(0); // tidak ada yang dikirim
    await alurJalan(t, v, job);
  });

  it('biaya AI pemeriksa hanya terlihat owner: editor dan reviewer tidak melihat biaya maupun angka batas', async () => {
    // (1) pemeriksaan berhasil: biaya_usd > 0 untuk owner, 0 untuk peran lain
    const t = await setup();
    t.fake.state.planJson = aiSama();
    const job = await t.mulai();
    t.asRole('owner');
    const vo = await t.tunggu(job, ['selesai']);
    expect(vo.ai.biaya_usd).toBeGreaterThan(0);
    for (const r of ['editor', 'reviewer'] as const) {
      t.asRole(r);
      const x = (await t.lihat(job)).json;
      expect(x.pola.ai.biaya_usd).toBe(0);
      expect(JSON.stringify(x)).not.toMatch(/\$\s?\d|terpakai/);
    }
    // (2) batas biaya habis: alasan yang tersimpan dan dibaca peran lain tidak berisi angka dolar
    const b = await setup({ budget: { daily_usd: 0, monthly_usd: 0, per_request_usd: 0 } });
    const jb = await b.mulai();
    const vb = await b.tunggu(jb, ['gagal']);
    expect(vb.ai.alasan).toBe('batas biaya AI tercapai, hubungi owner'); // kalimat tetap, tanpa sisa kurung atau titik
    for (const r of ['editor', 'reviewer', 'owner'] as const) {
      b.asRole(r);
      const x = (await b.lihat(jb)).json;
      expect(JSON.stringify(x.pola.ai), r).not.toMatch(/\$\s?\d|terpakai|perkiraan \d/i);
    }
  });

  it('harga model belum diisi -> diblokir sebelum memanggil (gerbang biaya yang sama dengan fitur AI lain)', async () => {
    const t = await setup();
    await t.store.update(t.store.connections()[0]!.connection_id, { prices: { input_per_mtok: 0, output_per_mtok: 0, per_audio_minute: 0 } });
    const v = await t.tunggu(await t.mulai(), ['gagal']);
    expect(v.ai.alasan).toBe('batas biaya AI: harga model belum diisi, hubungi owner');
    expect(t.fake.state.requests).toHaveLength(0);
  });
});

describe('PK-2 periksa ulang, antrean, pulih, gambar, peran', () => {
  it('periksa ulang maksimal 2 kali (pemeriksaan ke-4 ditolak)', async () => {
    const t = await setup();
    t.fake.state.planJson = aiSama();
    const job = await t.mulai();
    await t.tunggu(job, ['selesai']);
    for (let i = 0; i < 2; i++) {
      const r = await t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {});
      expect(r.status, `ulang ${i + 1}: ${JSON.stringify(r.json)}`).toBe(200);
      await t.pola.idle();
    }
    const v = (await t.lihat(job)).json.pola;
    expect(v.ai).toMatchObject({ status: 'selesai', percobaan: 3, sisa_periksa: 0, sisa_ulang: 0 });
    expect(v.ai.biaya_usd).toBeCloseTo(3 * ((9000 * 4 + 400 * 20) / 1e6), 6);
    const tolak = await t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {});
    expect(tolak.status).toBe(409);
    expect(tolak.json.error.message).toMatch(/paling banyak 2 kali/);
    expect(t.fake.count('anthropic.messages')).toBe(3);
  });

  it('dua periksa bersamaan: yang kedua 409 (satu pemeriksaan pada satu waktu untuk job yang sama)', async () => {
    const t = await setup();
    t.fake.state.planJson = aiSama();
    const job = await t.mulai();
    await t.tunggu(job, ['selesai']);
    t.fake.queue('anthropic.messages', { ...anthropicReply(JSON.stringify(aiSama())), delayMs: 300 });
    const [a, b] = await Promise.all([t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {}), new Promise((ok) => setTimeout(ok, 50)).then(() => t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {}))]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(409);
    await t.pola.idle();
  });

  it('ronde 2: dua periksa-ai persis bersamaan hanya menghasilkan satu panggilan AI berbayar; /pilih saat memeriksa tidak menampilkan pesan gagal', async () => {
    const t = await setup();
    t.fake.state.planJson = aiSama();
    const job = await t.mulai();
    await t.tunggu(job, ['selesai']);
    const sebelum = t.fake.count('anthropic.messages');
    t.fake.queue('anthropic.messages', { ...anthropicReply(JSON.stringify(aiSama())), delayMs: 400 });
    const [a, b] = await Promise.all([t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {}), t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    // selama memeriksa, /pilih menampilkan "AI sedang memeriksa" (bukan "Periksa ulang AI gagal")
    // Status AI berubah (mulai memeriksa) tidak menaikkan nomor revisi pilihan tim: klik tim langsung diterima, tanpa ulang.
    const revisiAwal = (await t.lihat(job)).json.pola.revisi as number;
    const p = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { expected_revisi: revisiAwal });
    expect(p.status, JSON.stringify(p.json)).toBe(200);
    expect(p.json.pola.ai).toMatchObject({ status: 'memeriksa', pesan: 'AI sedang memeriksa' });
    await t.pola.idle();
    // sesudah AI selesai, revisi hanya naik karena pilihan tim tadi (1 kali), bukan karena status AI
    expect((await t.lihat(job)).json.pola.revisi).toBe(revisiAwal + 1);
    expect(t.fake.count('anthropic.messages') - sebelum).toBe(1);
    expect((await t.lihat(job)).json.pola.ai.percobaan).toBe(2);
  });

  it('ronde 2: koneksi gagal tanpa biaya (kunci ditolak) tidak menghabiskan jatah periksa', async () => {
    const t = await setup();
    t.fake.queue('anthropic.messages', { status: 401, body: { error: { type: 'authentication_error' } } });
    const job = await t.mulai();
    const v = await t.tunggu(job, ['gagal']);
    expect(v.ai.biaya_usd).toBe(0);
    expect(v.ai.percobaan).toBe(0);
    expect(v.ai.sisa_periksa).toBe(3);
    expect(v.ai.sisa_ulang).toBe(2);
  });

  it('ronde 2: rute umum /engine/jobs menolak mode outfit dan pola (angka pola, kunci AI dan biaya hanya lewat rute khusus)', async () => {
    const t = await setup();
    const dir = path.dirname(engineJobDir(t.ws, 'b', 'AYS-20261215-001'));
    const jumlah = async () => (await fsp.readdir(dir).catch(() => [] as string[])).length;
    const sebelum = await jumlah();
    const palsu = { schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: 120, ketukan_mulai: 0, adegan: [{ id: 'a1', jalan_ketukan: 1, diam_ketukan: 1 }] };
    const outfit = await t.call('POST', '/api/projects/b/engine/jobs', { mode: 'outfit', sources: t.sources, outfit: { sound: '$sumber:contoh', model_sendiri: true, pola_data: palsu, adegan: [{ id: 'a1', footage: 'contoh' }] } });
    expect(outfit.status).toBe(400);
    expect(outfit.json.error.message).toMatch(/Ganti Outfit atau Beat Spot/);
    const baca = await t.call('POST', '/api/projects/b/engine/jobs', { mode: 'pola', sources: t.sources });
    expect(baca.status).toBe(400);
    expect(await jumlah()).toBe(sebelum); // tidak ada folder job yang dibuat
  });

  it('status "memeriksa" yang menggantung (server mati di tengah jalan) dianggap gagal "terputus, periksa ulang"', async () => {
    const t = await setup({ koneksi: false });
    const job = await t.mulai();
    await t.tunggu(job, ['mati']);
    const file = path.join(engineJobDir(t.ws, 'b', job), 'pola_app.json');
    const app = JSON.parse(await fsp.readFile(file, 'utf8'));
    app.ai.status = 'memeriksa';
    await fsp.writeFile(file, JSON.stringify(app));
    const v = (await t.lihat(job)).json.pola;
    expect(v.ai).toMatchObject({ status: 'gagal', alasan: 'terputus, periksa ulang' });
  });

  it('pola_app.json yang diubah tangan tetap dipulihkan ke bentuk sah (jawaban AI diperiksa ulang saat dibaca)', async () => {
    const t = await setup({ koneksi: false });
    const job = await t.mulai();
    await t.tunggu(job, ['mati']);
    const file = path.join(engineJobDir(t.ws, 'b', job), 'pola_app.json');
    const app = JSON.parse(await fsp.readFile(file, 'utf8'));
    app.ai.status = 'selesai';
    app.ai_jawaban = { ganti_baju: [{ detik: 1.47, alasan: 'D:\\rahasia\\kunci.txt' }], catatan: 5 };
    app.pilihan = { '../../x': 'ai', g1: 'lain' };
    await fsp.writeFile(file, JSON.stringify(app));
    const v = (await t.lihat(job)).json.pola;
    expect(JSON.stringify(v)).not.toContain('rahasia');
    expect(v.sah).toBe(true);
  });

  it('gambar kecil: hanya nama dari daftar, tanpa .jpg di alamat; path / nama lain 404', async () => {
    const t = await setup({ koneksi: false });
    const job = await t.mulai();
    await t.tunggu(job, ['mati']);
    for (const nama of ['titik_g1_sebelum', 'titik_f2_sesudah', 'titik_s1_sebelum', 'lembar_01', 'lembar_titik', 'sampul']) {
      const r = await t.call('GET', `/api/projects/b/pola/${job}/gambar/${nama}`);
      expect(r.status, nama).toBe(200);
      expect(r.type).toBe('image/jpeg');
    }
    for (const nama of ['titik_x1_sebelum', 'lembar_99', 'pola', '..', 'job', 'rahasia', 'lembar_01.jpg', '%2e%2e%2fjob']) {
      const r = await t.call('GET', `/api/projects/b/pola/${job}/gambar/${nama}`);
      expect([400, 404], nama).toContain(r.status);
    }
    expect((await t.call('GET', '/api/projects/b/pola/AYS-20260101-999/gambar/sampul')).status).toBe(404);
  });

  it('Reviewer hanya membaca (tidak bisa mulai / memilih / memeriksa); permintaan tidak sah ditolak', async () => {
    const t = await setup({ koneksi: false });
    const job = await t.mulai();
    const v = await t.tunggu(job, ['mati']);
    t.asRole('reviewer');
    expect((await t.lihat(job)).status).toBe(200);
    expect((await t.call('GET', `/api/projects/b/pola/${job}/gambar/sampul`)).status).toBe(200);
    expect((await t.call('POST', '/api/projects/b/pola', { sources: t.sources })).status).toBe(403);
    expect((await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { geser: { g1: 1 }, expected_revisi: v.revisi })).status).toBe(403);
    expect((await t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {})).status).toBe(403);
    t.asRole('editor');
    for (const body of [{}, { sources: [] }, { sources: [{ kunci: '$sumber:lain', ref: t.sources[0]!.ref }] }, { sources: t.sources, ai: 'ya' }, { sources: t.sources, lembar_hz: 3 }, { sources: t.sources, path: 'C:/x.mp4' }]) {
      const r = await t.call('POST', '/api/projects/b/pola', body);
      expect([400, 422], JSON.stringify(body)).toContain(r.status);
    }
    expect((await t.lihat('AYS-20260101-999')).status).toBe(404);
  });

  it('tanpa mesin terpasang: 409 jelas (bukan job yang menggantung)', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-pola-nomesin-'));
    cleanup.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
    const ws = await initWorkspace(path.join(dir, 'ws'));
    const app = createApp({ ws, routes: [...apiRoutes({ tmpDir: dir }), ...createPola(ws).routes] });
    const port = await app.listen(0);
    cleanup.push(() => app.close());
    const r = await new Promise<number>((ok, no) => {
      const data = Buffer.from('{}');
      const q = http.request({ host: HOST, port, path: '/api/projects/b/pola', method: 'POST', headers: { host: `${HOST}:${port}`, authorization: `Bearer ${app.token}`, 'content-type': 'application/json', 'content-length': String(data.length) } }, (res) => {
        res.resume();
        res.on('end', () => ok(res.statusCode ?? 0));
      });
      q.on('error', no);
      q.end(data);
    });
    expect(r).toBe(409);
  });
});

describe('PK-2 gambar dalam format tiap penyedia', () => {
  it('OpenAI: image_url data URL; Gemini: inline_data; kunci hanya di header', async () => {
    const o = await setup({ koneksi: 'openai' });
    o.fake.state.planJson = aiSama();
    await o.tunggu(await o.mulai(), ['selesai']);
    const ro = o.fake.state.requests.find((x) => x.key === 'openai.chat')!;
    const uo = (ro.body as { messages: { content: unknown }[] }).messages[1]!.content as { type: string; image_url?: { url: string } }[];
    expect(uo.filter((c) => c.type === 'image_url')).toHaveLength(5);
    expect(uo[0]!.image_url!.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(uo[uo.length - 1]!.type).toBe('text');
    expect(ro.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(ro.body)).not.toContain('RAHASIA');

    const g = await setup({ koneksi: 'gemini' });
    g.fake.state.planJson = aiSama();
    await g.tunggu(await g.mulai(), ['selesai']);
    const rg = g.fake.state.requests.find((x) => x.key === 'gemini.generate')!;
    const parts = (rg.body as { contents: { parts: unknown }[] }).contents[0]!.parts as { inline_data?: { mime_type: string; data: string }; text?: string }[];
    expect(parts.filter((p) => p.inline_data)).toHaveLength(5);
    expect(parts[0]!.inline_data!.mime_type).toBe('image/jpeg');
    expect(parts[parts.length - 1]!.text).toBeTruthy();
    expect(rg.headers['x-goog-api-key']).toBe(KEY);
    expect(JSON.stringify(rg.body)).not.toContain('RAHASIA');
  });
});

describe('PK-2 ronde 3: jawaban AI lama tidak hilang, biaya total, pilihan tanpa AI', () => {
  it('pilih AI untuk g3, periksa ulang gagal (500): pola akhir tetap memakai jawaban AI lama, ganti baju tidak hilang', async () => {
    const t = await setup();
    const ai = aiSama();
    ai.ganti_baju[2] = { detik: 9.47 + 2 * SPB, alasan: 'baju berubah agak lambat' };
    t.fake.state.planJson = ai;
    const job = await t.mulai();
    const v = await t.tunggu(job, ['selesai']);
    expect(ids(v.gabungan.butir).g3).toBe('beda_waktu/kuning/sistem');
    const pilih = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { g3: 'ai' }, expected_revisi: v.revisi });
    expect(pilih.status, JSON.stringify(pilih.json)).toBe(200);
    const sesudahPilih = pilih.json.pola.pola_akhir.adegan[2];
    expect(sesudahPilih).toMatchObject({ jalan_ketukan: 7, diam_ketukan: 1 });
    // periksa ulang gagal terus
    t.fake.queue('anthropic.messages', ...Array.from({ length: 3 }, () => ({ status: 500, body: { error: { type: 'api_error', message: 'galat' } } })));
    await t.store.update(t.store.connections()[0]!.connection_id, { cooldown_until: 0, status: 'ok' });
    const ulang = await t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {});
    expect(ulang.status, JSON.stringify(ulang.json)).toBe(200);
    const g = await t.tunggu(job, ['gagal']);
    expect(g.sah).toBe(true);
    expect(g.masalah).toEqual([]);
    expect(g.gabungan.ai_aktif).toBe(true); // jawaban AI yang sah tidak dibuang
    expect(g.ai.pesan).toMatch(/memakai jawaban AI sebelumnya/);
    expect(g.pola_akhir.adegan[2]).toMatchObject({ jalan_ketukan: 7, diam_ketukan: 1 });
    expect(g.pola_akhir.adegan).toHaveLength(6);
    await pastikanKunciTidakBocor(t, job);
  });

  it('AI mati: pilihan "ikut AI" untuk titik sistem ditolak 422; titik tidak pernah hilang', async () => {
    const t = await setup();
    const job = await t.mulai({ ai: false });
    const v = await t.tunggu(job, ['mati']);
    expect(v.gabungan.ai_aktif).toBe(false);
    const tolak = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { g1: 'ai' }, expected_revisi: v.revisi });
    expect(tolak.status).toBe(422);
    const ok = await t.call('POST', `/api/projects/b/pola/${job}/pilih`, { pilihan: { g1: 'sistem' }, expected_revisi: v.revisi });
    expect(ok.status).toBe(200);
    expect(ok.json.pola.pola_akhir.adegan[0]).toMatchObject({ jalan_ketukan: 2, diam_ketukan: 4 });
  });

  it('pilihan "ai" yang sudah tersimpan dan jawaban AI tidak ada (berkas diubah tangan) tidak membuang titik ganti baju', async () => {
    const t = await setup();
    const job = await t.mulai({ ai: false });
    const v = await t.tunggu(job, ['mati']);
    const file = path.join(engineJobDir(t.ws, 'b', job), 'pola_app.json');
    const app = JSON.parse(await fsp.readFile(file, 'utf8'));
    app.pilihan = { g3: 'ai' };
    await fsp.writeFile(file, JSON.stringify(app));
    const w = (await t.lihat(job)).json.pola;
    expect(w.sah).toBe(true);
    expect(w.pola_akhir.adegan[2]).toMatchObject({ jalan_ketukan: 5, diam_ketukan: 3 });
    expect(w.pola_akhir.adegan).toHaveLength(v.pola_akhir.adegan.length);
  });

  it('500 sekali lalu berhasil: biaya di job = total buku biaya (panggilan gagal ikut dihitung)', async () => {
    const t = await setup();
    t.fake.queue('anthropic.messages', { status: 500, body: { error: { type: 'api_error', message: 'sebentar' } } });
    t.fake.state.planJson = aiSama();
    const job = await t.mulai();
    const v = await t.tunggu(job, ['selesai']);
    expect(t.fake.count('anthropic.messages')).toBe(2);
    await t.ledger.flush();
    const buku = t.ledger.summary().month.usd;
    expect(buku).toBeGreaterThan(0);
    expect(v.ai.biaya_usd).toBeCloseTo(buku, 6);
    await pastikanKunciTidakBocor(t, job);
  });
});

describe('PK-2 failover antar koneksi AI', () => {
  it('koneksi pertama menjawab 400 (model tanpa gambar), koneksi kedua berhasil; status koneksi pertama TIDAK rusak', async () => {
    const t = await setup({ kedua: true });
    t.fake.queue('anthropic.messages', { status: 400, body: { error: { type: 'invalid_request_error', message: 'model ini tidak menerima gambar' } } });
    t.fake.state.planJson = aiSama();
    const job = await t.mulai();
    const v = await t.tunggu(job, ['selesai']);
    expect(v.ai).toMatchObject({ status: 'selesai', provider: 'openai', model: 'model-cadangan', percobaan: 1 });
    expect(t.fake.count('anthropic.messages')).toBe(1); // 400 tidak diulang
    expect(t.fake.count('openai.chat')).toBe(1);
    expect(v.gabungan.ringkasan.sepakat).toBe(6);
    // Koneksi teks yang sehat tidak ditandai rusak hanya karena permintaan bergambar ditolak.
    const [c1] = t.store.connections();
    expect(c1!.status).not.toBe('error');
    expect(c1!.last_error).toBeNull();
  });

  it('dua koneksi sama-sama gagal -> status gagal, alur tetap jalan, biaya job = buku biaya', async () => {
    const t = await setup({ kedua: true });
    t.fake.queue('anthropic.messages', { status: 400, body: { error: { type: 'invalid_request_error', message: 'tanpa gambar' } } });
    t.fake.queue('openai.chat', { status: 400, body: { error: { type: 'invalid_request_error', message: 'tanpa gambar juga' } } });
    const job = await t.mulai();
    const v = await t.tunggu(job, ['gagal']);
    expect(v.ai.alasan).toMatch(/Semua koneksi AI gagal/);
    expect(v.ai.pesan).toMatch(/^AI tidak memeriksa/);
    expect(v.gabungan.ai_aktif).toBe(false);
    expect(v.sah).toBe(true);
    expect(v.pola_akhir.adegan).toHaveLength(6);
    await t.ledger.flush();
    expect(v.ai.biaya_usd).toBeCloseTo(t.ledger.summary().month.usd, 6);
    for (const c of t.store.connections()) expect(c.status).not.toBe('error');
  });
});

/** Hasil baca palsu untuk video 60 dtk: hasil baca contoh diregangkan 2,6x, daftar lembar kontak 6 dtk per lembar (4 gambar per dtk). */
async function jadikanVideoPanjang(t: T, job: string): Promise<{ faktor: number }> {
  const faktor = 2.6;
  const dir = engineJobDir(t.ws, 'b', job);
  const file = path.join(dir, 'out', 'pola.json');
  const baca = JSON.parse(await fsp.readFile(file, 'utf8'));
  const r = (n: number) => Math.round(n * faktor * 1000) / 1000;
  baca.video.durasi = 60;
  baca.tempo = { ...baca.tempo, bpm: Math.round((baca.tempo.bpm / faktor) * 100) / 100, detik_per_ketukan: r(baca.tempo.detik_per_ketukan), ketukan_pertama: r(baca.tempo.ketukan_pertama), ketukan: baca.tempo.ketukan.map(r) };
  for (const a of baca.adegan) Object.assign(a, { mulai: r(a.mulai), ganti: r(a.ganti), akhir: r(a.akhir) });
  for (const x of [...baca.titik, ...baca.potongan_semu]) x.detik = r(x.detik);
  baca.diam = baca.diam.map((d: { dari: number; sampai: number }) => ({ dari: r(d.dari), sampai: r(d.sampai) }));
  baca.lembar = Array.from({ length: 10 }, (_, i) => ({ file: `pola/lembar_${String(i + 1).padStart(2, '0')}.jpg`, dari: i * 6, sampai: (i + 1) * 6, hz: 4, kolom: 6, baris: 4 }));
  const jpeg = await fsp.readFile(path.join(dir, 'out', 'pola', 'lembar_01.jpg'));
  for (const l of baca.lembar) await fsp.writeFile(path.join(dir, 'out', l.file), jpeg);
  await fsp.writeFile(file, JSON.stringify(baca));
  return { faktor };
}

describe('PK-2 video panjang: AI hanya melihat sebagian lembar kontak', () => {
  it('60 dtk dengan 10 lembar: 7 lembar + lembar titik dikirim, titik di bagian akhir abu (bukan kuning), pesan rentang dan jumlah gambar dibuang disimpan', async () => {
    const t = await setup();
    const job = await t.mulai({ ai: false });
    await t.tunggu(job, ['mati']);
    const { faktor } = await jadikanVideoPanjang(t, job);
    // AI menjawab untuk SEMUA titik (termasuk yang di luar gambar yang dikirim): yang di luar rentang dibuang dari jawaban.
    const ai = aiSama();
    ai.ganti_baju = gDetik.map((d) => ({ detik: d * faktor, alasan: 'baju berubah' }));
    ai.ganti_footage = fDetik.map((d) => ({ detik: d * faktor, alasan: 'orang berbeda' }));
    ai.diam = [{ dari: 1.47 * faktor, sampai: 3.7 * faktor }];
    t.fake.state.planJson = ai;
    const r = await t.call('POST', `/api/projects/b/pola/${job}/periksa-ai`, {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const v = await t.tunggu(job, ['selesai']);
    // 10 lembar + lembar titik = 11 gambar; batas 8 -> 3 lembar belakang (36-60 dtk) dibuang
    const req = t.fake.state.requests.filter((x) => x.key === 'anthropic.messages');
    expect(req).toHaveLength(1);
    const content = (req[0]!.body as { messages: { content: unknown }[] }).messages[0]!.content as { type: string; text?: string }[];
    expect(content.filter((c) => c.type === 'image')).toHaveLength(8);
    const kirim = JSON.parse(content[content.length - 1]!.text!);
    expect(kirim.rentang_terlihat_detik).toEqual([0, 42]);
    // yang dikirim ke AI hanya titik di dalam rentang
    for (const x of [...kirim.hasil_sistem.ganti_baju, ...kirim.hasil_sistem.ganti_footage]) expect(x.detik).toBeLessThanOrEqual(42);
    expect(kirim.hasil_sistem.ganti_baju.length).toBeLessThan(6);
    expect(JSON.stringify(req[0]!.body)).toContain('rentang_terlihat_detik');

    expect(v.ai).toMatchObject({ status: 'selesai', gambar_dibuang: 3, terlihat_sampai: 42 });
    expect(v.ai.pesan).toMatch(/AI hanya memeriksa 0–42 dtk/);
    expect(v.gabungan.terlihat_sampai).toBe(42);
    expect(v.gabungan.teks).toMatch(/AI hanya memeriksa 0–42 dtk/);
    const b = Object.fromEntries(v.gabungan.butir.map((x: { id: string; status: string; warna: string; sistem: { detik: number } | null }) => [x.id, x]));
    for (const id of ['g1', 'g2', 'g3', 'f1', 'f2', 'f3']) expect(b[id].status, id).toBe('sepakat'); // < 42 dtk
    for (const id of ['g5', 'g6', 'f5']) {
      expect(b[id].sistem.detik).toBeGreaterThan(42);
      expect(b[id].status, id).toBe('tanpa_ai');
      expect(b[id].warna, id).toBe('abu');
    }
    expect(v.gabungan.butir.some((x: { status: string }) => x.status === 'hanya_ai')).toBe(false);
    expect(v.sah).toBe(true);
    expect(v.pola_akhir.adegan).toHaveLength(6); // bawaan butir abu = hasil sistem
  });

  it('video di atas 42 dtk: server memilih 2 gambar per detik sendiri; pilihan tim (lembar_hz) tetap dihormati; video pendek tetap 4', async () => {
    const t = await setup({ koneksi: false });
    const regFile = path.join(t.ws.root, '.motionstudio', 'registry.json');
    const reg = JSON.parse(await fsp.readFile(regFile, 'utf8'));
    const ver = t.sources[0]!.ref.version_id as string;
    const hz = async (job: string) => JSON.parse(await fsp.readFile(path.join(engineJobDir(t.ws, 'b', job), 'job.json'), 'utf8')).pola.lembar_hz as number;
    const atur = async (detik: number) => {
      reg.versions[ver].probe = { duration_ms: detik * 1000, width: 720, height: 1280, video_codec: 'h264', audio_codec: 'aac' };
      await fsp.writeFile(regFile, JSON.stringify(reg));
    };
    await atur(60);
    expect(await hz(await t.mulai())).toBe(2);
    expect(await hz(await t.mulai({ lembar_hz: 4 }))).toBe(4);
    await atur(23.43);
    expect(await hz(await t.mulai())).toBe(4);
  });
});

describe('ronde 6: tanpaAngkaBiaya merapikan pesan lama penjaga biaya', () => {
  it('pesan per permintaan (dengan percobaan sebelumnya), harian, bulanan, dan gabungan dua koneksi', () => {
    expect(tanpaAngkaBiaya('Perkiraan biaya $0.0200 (+ $0.0100 dari percobaan sebelumnya) melebihi batas per permintaan $0.0500.')).toBe('Perkiraan biaya melebihi batas per permintaan.');
    expect(tanpaAngkaBiaya('Perkiraan biaya $0.0200 melebihi batas per permintaan $0.0500.')).toBe('Perkiraan biaya melebihi batas per permintaan.');
    expect(tanpaAngkaBiaya('Batas harian $1.00 akan terlewati (terpakai $0.90, perkiraan $0.20).')).toBe('Batas harian akan terlewati.');
    expect(tanpaAngkaBiaya('Batas bulanan $20.00 akan terlewati (terpakai $19.90 + $0.05 berjalan, perkiraan $0.20).')).toBe('Batas bulanan akan terlewati.');
    const dua = tanpaAngkaBiaya('A: Batas harian $1.00 akan terlewati (terpakai $0.90, perkiraan $0.20).; B: Batas bulanan $20.00 akan terlewati (terpakai $19.90, perkiraan $0.20).');
    expect(dua).toBe('A: Batas harian akan terlewati; B: Batas bulanan akan terlewati.');
    expect(dua).not.toMatch(/\s;|\.;|\$|\d/);
  });
});
