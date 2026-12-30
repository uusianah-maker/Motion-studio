import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openImageAiStore } from '../src/ai/imageAi.js';
import { openAiStore } from '../src/ai/store.js';
import { allowedRoles } from '../src/roles.js';
import type { Mt2SlotDaftar } from '../src/mt2/kontrak.js';
import { createMt2Mesin } from '../src/mt2/mesin.js';
import { ALAMAT_9ROUTER, MODEL_9ROUTER, mt2SlotRoutes, openMt2Slot } from '../src/mt2/slot.js';
import { siapkanMt2 } from './mt2/bantu.js';
import { type Panggilan, fetchPalsu, jawabJson, polosPng } from './mt2/gambar-uji.js';

const UTAMA = 'sk-9router-RAHASIAutama-0000';
const A = 'sk-9router-RAHASIAsatu-1111';
const B = 'sk-9router-RAHASIAdua-2222';
const SECRET = '77'.repeat(32);
const jadi = () => jawabJson({ data: [{ b64_json: polosPng(5, 6, 7).toString('base64') }] });
const gagal = (status: number, pesan = 'x') => jawabJson({ error: { message: pesan } }, status);
const minta = { mesin: 'gpt_image' as const, prompt: 'p', acuan: [], ukuran: '1024x1024' as const };
const pakai = (p: Panggilan) => p.headers.authorization?.replace('Bearer ', '');
const putus = (code: string) => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) }));

const cekGratis = (p: Panggilan) => /\/v1\/models(\/image)?$/.test(p.url) || (p.method === 'POST' && !!p.json && Object.keys(p.json as object).length === 0);
/** `jawab` decides per key; main key + spares A, B unless told otherwise. */
async function siapkan(jawab: (kunci: string, p: Panggilan) => Response | Promise<Response>, opts: { utama?: boolean; cadangan?: string[] } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-cd-'));
  const imageAi = await openImageAiStore(dir, SECRET);
  const aiStore = await openAiStore(dir, SECRET);
  const buka = () => openMt2Slot({ stateDir: dir, secretKeyEnv: SECRET, imageAi, aiStore });
  const slots = await buka();
  await slots.atur('gpt_image', { penyedia: '9router', harga: 500 });
  if (opts.utama !== false) await slots.setKunci('gpt_image', UTAMA);
  for (const api_key of opts.cadangan ?? [A, B]) await slots.tambahCadangan({ api_key });
  const f = fetchPalsu((p) => jawab(pakai(p)!, p));
  const jam = { t: 1_000_000 };
  const mesin = createMt2Mesin({ slots, imageAi, aiStore, fetchImpl: f.fetch, now: () => jam.t });
  // Without the free re-check that follows a refused key (empty request / model list): it makes no picture.
  const dicoba = () => f.calls.filter((p) => !cekGratis(p)).map(pakai);
  return { dir, slots, mesin, f, jam, buka, dicoba };
}
const galat = (p: Promise<unknown>) => p.then(() => new Error('tidak gagal'), (e: unknown) => e as Error);

describe('MT2 kunci cadangan: pindah otomatis (fetch palsu)', () => {
  it('kunci utama berhasil = cadangan tidak disentuh', async () => {
    const t = await siapkan(() => jadi());
    await t.mesin.buatGambar(minta);
    expect(t.dicoba()).toEqual([UTAMA]);
  });

  it.each([
    ['401', () => gagal(401)],
    ['402', () => gagal(402)],
    ['403', () => gagal(403)],
    ['429', () => gagal(429)],
    ['no credentials', () => gagal(404, 'No active credentials for provider: codex')],
    ['model tak dikenal', () => gagal(400, 'Unknown model')],
    ['502 tidak sampai ke ChatGPT', () => gagal(502, '[codex/gpt-image-2] [502]: fetch failed (cause: ECONNREFUSED)')],
    ['503 semua akun habis', () => gagal(503, 'All accounts unavailable')],
    ['503 menunggu jatah', () => gagal(503, '[codex/gpt-image-2] Unavailable (reset after 2h)')],
    ['EHOSTUNREACH', () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'EHOSTUNREACH', syscall: 'connect' }) }))],
    ['ECONNREFUSED', () => putus('ECONNREFUSED')],
    ['ENOTFOUND', () => putus('ENOTFOUND')],
    ['EAI_AGAIN', () => putus('EAI_AGAIN')],
    ['UND_ERR_CONNECT_TIMEOUT', () => putus('UND_ERR_CONNECT_TIMEOUT')],
  ])('%s: pindah ke kunci berikutnya sesuai urutan', async (_n, tolak) => {
    const t = await siapkan((k) => (k === B ? jadi() : tolak()));
    await expect(t.mesin.buatGambar(minta)).resolves.toMatchObject({ model: MODEL_9ROUTER });
    expect(t.dicoba()).toEqual([UTAMA, A, B]);
  });

  it.each([
    ['waktu habis', () => Promise.reject(new DOMException('t', 'TimeoutError'))],
    ['putus di tengah', () => putus('ECONNRESET')],
    ['500', () => gagal(500)],
    ['500 no credentials', () => gagal(500, 'no credentials')],
    ['504', () => gagal(504)],
    ['524', () => gagal(524)],
    ['502 bukan JSON', () => new Response('<html>bad gateway</html>', { status: 502 })],
    ['502 ChatGPT menerima tapi tanpa gambar', () => gagal(502, 'Codex completed without an image. No upstream image result was provided.')],
    ['502 dijawab teks', () => gagal(502, 'Codex returned text instead of an image: "I cannot help with that"')],
    ['502 lain', () => gagal(502, 'An error occurred while processing your request')],
    ['503 lain', () => gagal(503, 'something else')],
    ['502 upstream timeout', () => gagal(502, 'upstream request timed out')],
    ['200 tanpa gambar', () => jawabJson({ data: [] })],
    ['aturan isi', () => gagal(400, 'blocked by content policy')],
    ['isian salah', () => gagal(400, 'size not supported')],
  ])('%s: TIDAK pindah (bisa terbayar dua kali)', async (_n, jawab) => {
    const t = await siapkan(() => jawab());
    await expect(t.mesin.buatGambar(minta)).rejects.toThrow();
    expect(t.dicoba()).toEqual([UTAMA]);
  });

  it('otomatis: GPT Image berhasil = Gemini tidak disentuh', async () => {
    const t = await siapkan(() => jadi(), { cadangan: [] });
    await expect(t.mesin.buatGambar({ ...minta, mesin: 'otomatis' })).resolves.toMatchObject({ model: MODEL_9ROUTER });
    expect(t.f.calls).toHaveLength(1);
  });

  it('otomatis: GPT Image gagal = pindah ke Gemini; dua-duanya gagal = pesan menyebut keduanya', async () => {
    let semua = false;
    let n = 0;
    const t = await siapkan(() => (semua || ++n === 1 ? gagal(500, 'rusak') : jadi()), { cadangan: [] });
    const r = await t.mesin.buatGambar({ ...minta, mesin: 'otomatis' });
    expect(r.model.startsWith('ag/')).toBe(true);
    expect(t.f.calls).toHaveLength(2);
    semua = true;
    expect((await galat(t.mesin.buatGambar({ ...minta, mesin: 'otomatis' }))).message).toMatch(/^GPT Image gagal: .*Gemini juga gagal: /);
  });

  it('dibatalkan di antara percobaan: kunci berikutnya tidak dipakai', async () => {
    const c = new AbortController();
    const t = await siapkan(() => {
      c.abort();
      return gagal(401);
    });
    await expect(t.mesin.buatGambar({ ...minta, signal: c.signal })).rejects.toThrow('Dibatalkan');
    expect(t.dicoba()).toEqual([UTAMA]);
  });

  it('kunci yang ditolak ditaruh paling belakang 10 menit, tetap dicoba kalau yang lain gagal', async () => {
    let semuaGagal = false;
    const t = await siapkan((k) => (semuaGagal || k === UTAMA ? gagal(429) : jadi()));
    await t.mesin.buatGambar(minta);
    await t.mesin.buatGambar(minta);
    expect(t.dicoba()).toEqual([UTAMA, A, A]);
    t.jam.t += 10 * 60_000 + 1;
    await t.mesin.buatGambar(minta);
    expect(t.dicoba().slice(3)).toEqual([UTAMA, A]);
    semuaGagal = true;
    t.f.calls.length = 0;
    await expect(t.mesin.buatGambar(minta)).rejects.toThrow('3 kunci sudah dicoba');
    expect(t.dicoba()).toEqual([A, B, UTAMA]);
  });

  it('semua gagal: jumlah + alasan terakhir, tanpa kunci; satu kunci saja = pesan seperti dulu', async () => {
    const t = await siapkan((k) => gagal(k === B ? 429 : 401, `bad ${k}`));
    const e = await galat(t.mesin.buatGambar(minta));
    expect(e.message).toMatch(/^3 kunci sudah dicoba, semua gagal\. Yang terakhir: Kuota/);
    expect(e.message).not.toContain('RAHASIA');
    const satu = await siapkan(() => gagal(401, 'unauthorized'), { cadangan: [] });
    expect((await galat(satu.mesin.buatGambar(minta))).message).toBe('Kunci 9router ditolak (kunci tidak dikenali penyedia)');
  });

  it('kunci utama kosong tapi ada cadangan aktif: tetap siap dan jalan; harga ikut slot utama', async () => {
    const t = await siapkan(() => jadi(), { utama: false, cadangan: [A] });
    expect((await t.mesin.status()).gpt_image).toBe(true);
    expect((await t.mesin.harga()).per_gambar.gpt_image).toBe(500);
    await t.mesin.buatGambar(minta);
    expect(t.dicoba()).toEqual([A]);
    await t.slots.aturCadangan(t.slots.cadangan()[0]!.id, { aktif: false });
    expect((await t.mesin.status()).gpt_image).toBe(false);
    await expect(t.mesin.buatGambar(minta)).rejects.toThrow('Kunci GPT Image belum diisi');
  });

  it('kunci utama apimart: ditolak saat kirim = pindah; gagal sesudah diterima apimart = tidak', async () => {
    const coba = async (jawab: (p: Panggilan) => Response) => {
      const t = await siapkan((k, p) => (k === A ? jadi() : jawab(p)), { utama: false, cadangan: [A] });
      await t.slots.atur('gpt_image', { penyedia: 'apimart' });
      await t.slots.setKunci('gpt_image', UTAMA);
      const mesin = createMt2Mesin({ slots: t.slots, imageAi: {} as never, aiStore: {} as never, fetchImpl: t.f.fetch, sleep: async () => undefined });
      await mesin.buatGambar(minta).catch(() => undefined);
      return t.dicoba();
    };
    expect(await coba(() => gagal(401))).toEqual([UTAMA, A]);
    expect(await coba((p) => (p.method === 'POST' ? jawabJson({ data: [{ task_id: 't1' }] }) : gagal(401)))).toEqual([UTAMA, UTAMA]);
  });

  it('kunci utama gagal dites tapi cadangan baik: tetap siap', async () => {
    const t = await siapkan(() => jadi(), { cadangan: [A] });
    await t.slots.tes('gpt_image', { fetchImpl: fetchPalsu(() => gagal(401)).fetch });
    expect((await t.mesin.status()).gpt_image).toBe(true);
  });

  it('Nano Banana 3 meminjam kunci utama: penolakannya tidak menggeser kunci utama GPT Image', async () => {
    const t = await siapkan((_k, p) => (String((p.json as { model?: string }).model).startsWith('ag/') ? gagal(403, '[antigravity/x] [403]: no') : jadi()));
    await galat(t.mesin.buatGambar({ ...minta, mesin: 'nano_9router' }));
    await t.mesin.buatGambar(minta);
    expect(t.dicoba()).toEqual([UTAMA, UTAMA]);
  });

  it('nano_9router tidak pindah ke cadangan', async () => {
    const t = await siapkan(() => gagal(401));
    await expect(t.mesin.buatGambar({ ...minta, mesin: 'nano_9router' })).rejects.toThrow();
    expect(t.dicoba()).toEqual([UTAMA]);
  });
});

describe('MT2 kunci cadangan: simpan', () => {
  it('tersegel di disk, urutan tetap sesudah dibuka ulang, file lama tanpa daftar tetap terbuka', async () => {
    const t = await siapkan(() => jadi());
    const [a, b] = t.slots.cadangan();
    expect(a!.id).toMatch(/^cd-[0-9a-f]+$/);
    await t.slots.aturCadangan(b!.id, { geser: 'naik' });
    const file = path.join(t.dir, 'mt2-slot.json');
    const isi = await fsp.readFile(file, 'utf8');
    expect(isi).not.toContain('RAHASIA');
    const ulang = await t.buka();
    expect((await ulang.rantaiGambar()).map((m) => m.kunci)).toEqual([UTAMA, B, A]);
    expect(JSON.stringify(ulang.cadangan())).not.toContain('RAHASIA');

    const rusak = JSON.parse(isi) as { cadangan: { id: string }[] };
    rusak.cadangan[0]!.id = 'cd-lain';
    await fsp.writeFile(file, JSON.stringify(rusak));
    await expect(t.buka()).rejects.toThrow('tidak bisa dibuka');

    const lama = JSON.parse(isi) as Record<string, unknown>;
    delete lama.cadangan;
    await fsp.writeFile(file, JSON.stringify(lama));
    expect((await t.buka()).cadangan()).toEqual([]);
  });
});

describe('MT2 kunci cadangan: rute', () => {
  const siapRute = async () => {
    const f = fetchPalsu((p) => (pakai(p) === B ? gagal(401) : gagal(400, 'missing prompt')));
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    const post = (url: string, body: unknown = {}) => t.panggil<Mt2SlotDaftar>('POST', `/api/ai/mt2-slot${url}`, body);
    return { ...t, f, post };
  };

  it('tambah (langsung dites gratis), atur, tes, geser, hapus', async () => {
    const t = await siapRute();
    let d = await t.post('/cadangan', { api_key: A });
    expect(d.cadangan[0]).toMatchObject({ nama: 'Cadangan 1', alamat: ALAMAT_9ROUTER, model: MODEL_9ROUTER, key_hint: '…1111', aktif: true, status: 'tersambung' });
    expect(t.f.calls.at(-1)).toMatchObject({ url: `${ALAMAT_9ROUTER}/v1/images/generations`, json: {} });
    d = await t.post('/cadangan', { api_key: B, nama: 'Kantor', alamat: 'http://192.168.1.20:20128/v1', model: 'cx/lain' });
    expect(d.cadangan[1]).toMatchObject({ nama: 'Kantor', alamat: 'http://192.168.1.20:20128', model: 'cx/lain', status: 'gagal' });
    const [a, b] = d.cadangan.map((c) => c.id) as [string, string];

    const n = t.f.calls.length;
    d = await t.post(`/cadangan/${a}/atur`, { model: 'cx/baru' });
    expect(d.cadangan[0]).toMatchObject({ model: 'cx/baru', status: 'tersambung' });
    expect(t.f.calls).toHaveLength(n + 1);
    d = await t.post(`/cadangan/${a}/atur`, { alamat: 'http://192.168.1.30:20128' });
    expect(d.cadangan[0]!.status).toBe('tersambung');
    expect(t.f.calls).toHaveLength(n + 2);
    d = await t.post(`/cadangan/${b}/atur`, { api_key: 'sk-9router-RAHASIAtiga-3333', geser: 'naik', aktif: false });
    expect(d.cadangan[0]).toMatchObject({ id: b, key_hint: '…3333', status: 'tersambung', aktif: false });
    d = await t.post(`/cadangan/${a}/tes`);
    expect(t.f.calls).toHaveLength(n + 4);
    expect(JSON.stringify(d)).not.toContain('RAHASIA');
    expect(JSON.stringify(await t.panggil('GET', '/api/ai/mt2-slot'))).not.toContain('RAHASIA');
    d = await t.post(`/cadangan/${b}/hapus`);
    expect(d.cadangan.map((c) => c.id)).toEqual([a]);
  });

  it('penolakan: isian salah, kembar, penuh, id tak ada', async () => {
    const t = await siapRute();
    await t.post('/gpt_image/atur', { penyedia: '9router' });
    await t.post('/gpt_image/kunci', { api_key: UTAMA });
    const d = await t.post('/cadangan', { api_key: A });
    const id = d.cadangan[0]!.id;
    for (const [body, pesan] of [
      [{}, /Kunci API tidak valid/],
      [{ api_key: 'pendek' }, /Kunci API tidak valid/],
      [{ api_key: B, model: 'tanpaawalan' }, /awalan/],
      [{ api_key: B, alamat: 'http://contoh.id' }, /Alamat 9router/],
      [{ api_key: B, nama: 'x'.repeat(61) }, /Nama maks 60/],
      [{ api_key: B, penyedia: 'openai' }, /Field tidak dikenal/],
      [{ api_key: A }, /sudah ada/],
      [{ api_key: UTAMA }, /kunci utama/],
    ] as const)
      await expect(t.post('/cadangan', body)).rejects.toThrow(pesan);
    await expect(t.post(`/cadangan/${id}/atur`, { api_key: UTAMA })).rejects.toThrow('kunci utama');
    await expect(t.post(`/cadangan/${id}/atur`, { aktif: 'ya' })).rejects.toThrow('aktif');
    await expect(t.post(`/cadangan/${id}/atur`, { geser: 'kiri' })).rejects.toThrow('naik atau turun');
    await expect(t.post(`/cadangan/${id}/atur`, { lain: 1 })).rejects.toThrow('Field tidak dikenal');
    await expect(t.post(`/cadangan/${id}/tes`, { x: 1 })).rejects.toThrow('Field tidak dikenal');
    await expect(t.post(`/cadangan/${id}/hapus`, { x: 1 })).rejects.toThrow('Field tidak dikenal');
    for (const aksi of ['atur', 'tes', 'hapus']) await expect(t.post(`/cadangan/cd-tidakada/${aksi}`)).rejects.toMatchObject({ status: 404 });
    for (let i = 1; i < 20; i++) await t.post('/cadangan', { api_key: `sk-9router-cadangan-${i}` });
    await expect(t.post('/cadangan', { api_key: B })).rejects.toThrow('penuh');
  });

  it('hanya owner: semua rute cadangan', () => {
    const rute = mt2SlotRoutes({} as never, {}).filter((r) => r.path.includes('/cadangan'));
    expect(rute).toHaveLength(4);
    for (const r of rute) expect(allowedRoles(r.method, r.path)).toEqual(['owner']);
  });
});

describe('MT2 kunci cadangan: kunci sama + akun Google (fetch palsu)', () => {
  it('menandai cadangan yang kuncinya sama dengan kunci utama', async () => {
    const t = await siapkan(() => jadi());
    expect([...(await t.slots.cadanganSamaUtama())]).toEqual([]);
    await t.slots.setKunci('gpt_image', A);
    expect([...(await t.slots.cadanganSamaUtama())]).toEqual([t.slots.cadangan()[0]!.id]);
    await t.slots.atur('gpt_image', { penyedia: 'openai' });
    expect((await t.slots.cadanganSamaUtama()).size).toBe(0);
  });

  it('cadangan Google: tes gagal kalau akun Google belum ada di 9router, tersambung kalau ada', async () => {
    const t = await siapkan(() => jadi(), { cadangan: [A] });
    const id = t.slots.cadangan()[0]!.id;
    const jawab = (ids: string[]) => fetchPalsu((c) => (c.url.endsWith('/v1/models/image') ? jawabJson({ data: ids.map((x) => ({ id: x })) }) : gagal(400))).fetch;
    expect(await t.slots.aturCadangan(id, { model: 'ag/gemini-nano-banana-3' })).toBe(true);
    await t.slots.tesCadangan(id, { fetchImpl: jawab(['cx/gpt-image-2']) });
    expect(t.slots.cadangan()[0]).toMatchObject({ status: 'gagal', pesan: expect.stringContaining('akun Google (ag) belum tersambung') });
    await t.slots.tesCadangan(id, { fetchImpl: jawab(['ag/gemini-3.1-flash-image']) });
    expect(t.slots.cadangan()[0]!.status).toBe('tersambung');
  });
});

describe('MT2 tanda sambungan: kunci yang ditolak saat dipakai langsung ditandai gagal', () => {
  const status = async (t: Awaited<ReturnType<typeof siapkan>>) => ({ gpt: (await t.slots.view('gpt_image')).status, nano: (await t.slots.view('nano_9router')).status, serep: t.slots.cadangan().map((c) => c.status) });
  const kosong = (p: Panggilan) => Object.keys((p.json as object) ?? {}).length === 0;
  const lulus = { fetchImpl: fetchPalsu(() => gagal(400, 'missing prompt')).fetch };

  it('semua tempat yang memakai kunci yang sama ikut gagal, kunci lain tidak; tersimpan', async () => {
    const t = await siapkan((k) => (k === UTAMA ? gagal(401) : jadi()), { cadangan: [A] });
    await t.slots.setKunci('nano_9router', UTAMA);
    await t.slots.tes('gpt_image', lulus);
    await t.slots.tes('nano_9router', lulus);
    await t.slots.tesCadangan(t.slots.cadangan()[0]!.id, lulus);
    expect(await status(t)).toEqual({ gpt: 'tersambung', nano: 'tersambung', serep: ['tersambung'] });
    await t.mesin.buatGambar(minta);
    expect(await status(t)).toEqual({ gpt: 'gagal', nano: 'gagal', serep: ['tersambung'] });
    expect(await t.mesin.status()).toMatchObject({ gpt_image: true, nano_9router: false, bermasalah: ['gpt_image', 'nano_9router'] });
    expect((await (await t.buka()).view('gpt_image')).pesan).toBe('Kunci ditolak 9router (HTTP 401)');
  });

  it('akun AI di balik 9router ditolak tapi kuncinya benar: tetap tersambung', async () => {
    const t = await siapkan((_k, p) => (kosong(p) ? gagal(400, 'missing prompt') : gagal(403, '[codex/gpt-image-2] [403]: no')), { cadangan: [] });
    await t.slots.tes('gpt_image', lulus);
    await galat(t.mesin.buatGambar(minta));
    expect((await status(t)).gpt).toBe('tersambung');
  });

  it('kuota habis atau tes ulang putus: tidak ditandai', async () => {
    const kuota = await siapkan(() => gagal(429), { cadangan: [] });
    await kuota.slots.tes('gpt_image', lulus);
    await galat(kuota.mesin.buatGambar(minta));
    expect((await status(kuota)).gpt).toBe('tersambung');
    const t = await siapkan((_k, p) => (kosong(p) ? putus('ECONNRESET') : gagal(401)), { cadangan: [] });
    await t.slots.tes('gpt_image', lulus);
    expect((await galat(t.mesin.buatGambar(minta))).message).toContain('Kunci 9router ditolak');
    expect((await status(t)).gpt).toBe('tersambung');
  });

  it('kunci sudah diganti saat tes ulang berjalan: kunci baru tidak ikut merah', async () => {
    const t = await siapkan(async (_k, p) => {
      if (kosong(p)) await t.slots.setKunci('gpt_image', B);
      return gagal(401);
    }, { cadangan: [] });
    await galat(t.mesin.buatGambar(minta));
    expect((await status(t)).gpt).toBe('belum_dites');
  });

  it('kunci GPT Image diganti: Nano Banana 3 yang meminjamnya langsung dites lagi', async () => {
    const t = await siapkan((k) => (k === UTAMA ? gagal(401) : gagal(400, 'missing prompt')), { cadangan: [] });
    await galat(t.mesin.buatGambar(minta));
    expect(await status(t)).toMatchObject({ gpt: 'gagal', nano: 'gagal' });
    const rute = mt2SlotRoutes(t.slots, { fetchImpl: t.f.fetch }).find((r) => r.path === '/api/ai/mt2-slot/:slot/kunci')!;
    const { Readable } = await import('node:stream');
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ api_key: B }))]), { headers: { 'content-type': 'application/json' }, method: 'POST' });
    await rute.handle({ req, params: { slot: 'gpt_image' } } as never);
    expect(await status(t)).toMatchObject({ gpt: 'tersambung', nano: 'tersambung' });
  });
});
