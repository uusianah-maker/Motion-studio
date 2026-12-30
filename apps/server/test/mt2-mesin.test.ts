import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openAiStore } from '../src/ai/store.js';
import { openImageAiStore } from '../src/ai/imageAi.js';
import { createMt2Biaya } from '../src/mt2/biaya.js';
import { createMt2Konfirmasi } from '../src/mt2/konfirmasi.js';
import { type Mt2Berkas, Mt2MesinError } from '../src/mt2/kontrak.js';
import { createMt2Mesin } from '../src/mt2/mesin.js';
import { openMt2Slot } from '../src/mt2/slot.js';
import { siapkanMt2, mesinPalsu } from './mt2/bantu.js';
import { MP4_UJI, fetchPalsu, jawabBytes, jawabJson, polosPng, wajahPng } from './mt2/gambar-uji.js';

const KUNCI = 'sk-proj-RAHASIAmesinabcdefgh1111';
const BELI = 'beli-RAHASIAmesin-key-2222';
const APIM = 'am-RAHASIAmesin-key-3333';
const acuan = (n: number): Mt2Berkas[] => Array.from({ length: n }, (_, i) => ({ name: `a${i}.png`, bytes: wajahPng(i), mime: 'image/png' }));

async function siapkan(fetchImpl: typeof fetch, opsi: { openai?: boolean; apimart?: boolean; beli?: boolean } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-m-'));
  const secret = '66'.repeat(32);
  const imageAi = await openImageAiStore(dir, secret);
  const aiStore = await openAiStore(dir, secret);
  const slots = await openMt2Slot({ stateDir: dir, secretKeyEnv: secret, imageAi, aiStore });
  if (opsi.openai) await slots.setKunci('gpt_image', KUNCI);
  if (opsi.apimart) {
    await slots.atur('gpt_image', { penyedia: 'apimart' });
    await slots.setKunci('gpt_image', APIM);
  }
  if (opsi.beli) {
    await slots.setKunci('nano_banana', BELI);
  }
  const mesin = createMt2Mesin({ slots, imageAi, aiStore, fetchImpl, sleep: async () => undefined });
  return { dir, slots, imageAi, aiStore, mesin };
}

describe('MT2 mesin AI (fetch palsu, tanpa biaya)', () => {
  it('GPT Image via OpenAI: multipart images/edits with ALL references, model + size, picture back', async () => {
    const hasil = wajahPng(2);
    const f = fetchPalsu(() => jawabJson({ data: [{ b64_json: hasil.toString('base64') }] }));
    const { mesin } = await siapkan(f.fetch, { openai: true });
    const r = await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'portrait of the same person', acuan: acuan(3), ukuran: '1024x1536' });
    expect(r).toMatchObject({ mime: 'image/png', model: 'gpt-image-1' });
    expect(r.bytes.equals(hasil)).toBe(true);
    expect(f.calls).toHaveLength(1);
    const c = f.calls[0]!;
    expect(c).toMatchObject({ url: 'https://api.openai.com/v1/images/edits', method: 'POST' });
    expect(c.headers.authorization).toBe(`Bearer ${KUNCI}`);
    expect(c.form!.get('model')).toBe('gpt-image-1');
    expect(c.form!.get('size')).toBe('1024x1536');
    expect(c.form!.get('prompt')).toBe('portrait of the same person');
    expect(c.form!.getAll('image[]')).toHaveLength(3);
  });

  it('GPT Image via OpenAI without references uses images/generations (edits needs a picture)', async () => {
    const f = fetchPalsu(() => jawabJson({ data: [{ b64_json: polosPng(10, 20, 30).toString('base64') }] }));
    const { mesin } = await siapkan(f.fetch, { openai: true });
    await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'empty hotel room', acuan: [], ukuran: '1024x1536' });
    expect(f.calls[0]).toMatchObject({ url: 'https://api.openai.com/v1/images/generations' });
    expect(f.calls[0]!.json).toMatchObject({ model: 'gpt-image-1', prompt: 'empty hotel room', size: '1024x1536', n: 1 });
  });

  it('GPT Image via apimart: submit with every reference as data URI, poll the task, download the result', async () => {
    const hasil = polosPng(1, 2, 3, 80, 120);
    const f = fetchPalsu((p) => {
      if (p.method === 'POST') return jawabJson({ data: [{ task_id: 'tugas1' }] });
      if (p.url.endsWith('/v1/tasks/tugas1')) return jawabJson({ data: { status: 'completed', result: { images: [{ url: ['https://upload.apimart.ai/x/hasil.png'] }] } } });
      if (p.url === 'https://upload.apimart.ai/x/hasil.png') return jawabBytes(hasil);
      return jawabJson({}, 404);
    });
    const { mesin } = await siapkan(f.fetch, { apimart: true });
    const r = await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: acuan(3), ukuran: '1024x1024' });
    expect(r.model).toBe('gpt-image-2');
    expect(r.bytes.equals(hasil)).toBe(true);
    const kirim = f.calls[0]!;
    expect(kirim).toMatchObject({ url: 'https://api.apimart.ai/v1/images/generations' });
    expect(kirim.json).toMatchObject({ model: 'gpt-image-2', size: '1:1', n: 1 });
    expect((kirim.json!.image_urls as string[]).length).toBe(3);
    expect((kirim.json!.image_urls as string[])[0]).toMatch(/^data:image\/png;base64,/);
  });

  it('Nano Banana via beliapi: nano-banana-2.1, max 4 references, ratio from size, async task', async () => {
    const hasil = polosPng(9, 9, 9, 70, 110);
    const f = fetchPalsu((p) => {
      if (p.url === 'https://beliapi.com/v1/generations') return jawabJson({ id: 'g-1' }, 202);
      if (p.url === 'https://beliapi.com/v1/tasks/g-1') return jawabJson({ status: 'completed', output_url: '/v1/tasks/g-1/output' });
      if (p.url === 'https://beliapi.com/v1/tasks/g-1/output') return jawabBytes(hasil);
      return jawabJson({}, 404);
    });
    const { mesin } = await siapkan(f.fetch, { beli: true });
    const r = await mesin.buatGambar({ mesin: 'nano_banana', prompt: 'backup picture', acuan: acuan(6), ukuran: '1024x1536' });
    expect(r).toMatchObject({ model: 'nano-banana-2.1', mime: 'image/png' });
    const kirim = f.calls[0]!;
    expect(kirim.headers.authorization).toBe(`Bearer ${BELI}`);
    expect(kirim.headers['idempotency-key']).toBeTruthy();
    expect(kirim.json).toMatchObject({ model: 'nano-banana-2.1', prompt: 'backup picture', ratio: '9:16' });
    expect((kirim.json!.images as string[]).length).toBe(4);
  });

  it('Omni Flash: beliapi omni-1.2, mode sfv, the picture is the only media, MP4 bytes back; status is reported', async () => {
    const statuses: string[] = [];
    const f = fetchPalsu((p) => {
      if (p.url === 'https://beliapi.com/v1/generations') return jawabJson({ id: 'v-1' }, 202);
      if (p.url === 'https://beliapi.com/v1/tasks/v-1') return jawabJson({ status: 'completed' });
      if (p.url === 'https://beliapi.com/v1/tasks/v-1/output') return jawabBytes(MP4_UJI, 'video/mp4');
      return jawabJson({}, 404);
    });
    const { mesin, slots } = await siapkan(f.fetch, { beli: true });
    // omni has no key of its own: it uses the Nano Banana (beliapi) one
    expect((await slots.muat('omni'))?.asal).toBe('pinjam');
    const gambar: Mt2Berkas = { name: 'adegan.png', bytes: wajahPng(0), mime: 'image/png' };
    const r = await mesin.gerakkan({ gambar, prompt: 'she turns slowly and smiles', durasi_detik: 4.4, onStatus: (s) => statuses.push(s) });
    expect(r).toMatchObject({ model: 'omni-1.2' });
    expect(r.bytes.equals(MP4_UJI)).toBe(true);
    const b = f.calls[0]!.json!;
    expect(b).toMatchObject({ model: 'omni-1.2', mode: 'sfv', ratio: '9:16' });
    expect(b.media as string[]).toHaveLength(1);
    expect((b.media as string[])[0]).toBe(`data:image/png;base64,${gambar.bytes.toString('base64')}`);
    expect(String(b.prompt)).toContain('she turns slowly and smiles');
    expect(String(b.prompt)).toMatch(/about 4 seconds/);
    expect(statuses).toContain('completed');
    expect(f.calls[0]!.headers.authorization).toBe(`Bearer ${BELI}`);
  });

  it('Omni refuses a result that is not an MP4 and a start picture over 5 MB', async () => {
    const f = fetchPalsu((p) => {
      if (p.url.endsWith('/v1/generations')) return jawabJson({ id: 'v-2' }, 202);
      if (p.url.endsWith('/v1/tasks/v-2')) return jawabJson({ status: 'completed' });
      return jawabBytes(Buffer.alloc(500, 1));
    });
    const { mesin } = await siapkan(f.fetch, { beli: true });
    await expect(mesin.gerakkan({ gambar: { name: 'a.png', bytes: wajahPng(), mime: 'image/png' }, prompt: 'x', durasi_detik: 3 })).rejects.toThrow(/bukan video/);
    await expect(mesin.gerakkan({ gambar: { name: 'b.png', bytes: Buffer.alloc(6 * 1024 * 1024), mime: 'image/png' }, prompt: 'x', durasi_detik: 3 })).rejects.toMatchObject({ kind: 'config' });
  });

  it('no key = Indonesian config error before any call; provider errors become Mt2MesinError without the key', async () => {
    const f = fetchPalsu(() => jawabJson({ error: { message: `Incorrect API key provided: ${KUNCI}` } }, 401));
    const kosong = await siapkan(f.fetch);
    await expect(kosong.mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: [], ukuran: '1024x1024' })).rejects.toMatchObject({ name: 'Mt2MesinError', kind: 'config', message: expect.stringMatching(/belum diisi/) });
    await expect(kosong.mesin.gerakkan({ gambar: { name: 'a.png', bytes: wajahPng(), mime: 'image/png' }, prompt: 'x', durasi_detik: 3 })).rejects.toMatchObject({ kind: 'config' });
    expect(f.calls).toHaveLength(0);
    expect(await kosong.mesin.penilai({ frames: [], konteks: 'x' })).toBeNull();

    const { mesin } = await siapkan(f.fetch, { openai: true });
    const e = (await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: acuan(1), ukuran: '1024x1024' }).catch((x: unknown) => x)) as Mt2MesinError;
    expect(e).toBeInstanceOf(Mt2MesinError);
    expect(e.kind).toBe('key');
    expect(e.message).toMatch(/ditolak/);
    expect(e.message).not.toContain(KUNCI);
    expect(e.message).not.toContain('RAHASIA');

    for (const [status, kind] of [
      [429, 'quota'],
      [500, 'lain'],
    ] as const) {
      const g = fetchPalsu(() => jawabJson({ error: { message: 'x' } }, status));
      const { mesin: m } = await siapkan(g.fetch, { openai: true });
      await expect(m.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: acuan(1), ukuran: '1024x1024' })).rejects.toMatchObject({ kind });
    }
    const s = fetchPalsu(() => jawabJson({ error: { message: 'Your request was rejected by the safety system / moderation policy' } }, 400));
    expect(await siapkan(s.fetch, { openai: true }).then((x) => x.mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: acuan(1), ukuran: '1024x1024' }).catch((z: Mt2MesinError) => z.kind))).toBe('ditolak');
    // network failure message has no key either
    const n = fetchPalsu(() => {
      throw new TypeError(`fetch failed for ${KUNCI}`);
    });
    const ne = (await siapkan(n.fetch, { openai: true }).then((x) => x.mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: acuan(1), ukuran: '1024x1024' }).catch((z: unknown) => z))) as Mt2MesinError;
    expect(ne.kind).toBe('jaringan');
    expect(ne.message).not.toContain(KUNCI);
  });

  it('a cancelled call (AbortSignal) is "batal", and nothing is sent when already cancelled', async () => {
    const f = fetchPalsu(() => jawabJson({}));
    const { mesin } = await siapkan(f.fetch, { openai: true });
    const ac = new AbortController();
    ac.abort();
    await expect(mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: [], ukuran: '1024x1024', signal: ac.signal })).rejects.toMatchObject({ kind: 'batal' });
    expect(f.calls).toHaveLength(0);
  });

  it('status + harga come from the slots (prices, note, daily cap)', async () => {
    const f = fetchPalsu(() => jawabJson({}));
    const { mesin, slots } = await siapkan(f.fetch, { openai: true, beli: true });
    await slots.atur('gpt_image', { harga: 700 });
    await slots.atur('nano_banana', { harga: 300 });
    await slots.atur('omni', { harga: 2500, catatan: 'Paket unlimited s/d 24 Des 2026' });
    await slots.setBatas(40000);
    expect(await mesin.harga()).toEqual({ per_gambar: { otomatis: 700, gpt_image: 700, nano_9router: 0, nano_banana: 300 }, per_potongan: 2500, per_potongan_mc: 0, batas_harian: 40000, catatan_video: 'Paket unlimited s/d 24 Des 2026' });
    expect(await mesin.status()).toEqual({ gpt_image: true, nano_9router: false, nano_banana: true, omni: true, motion_control: false, penilai: false, bermasalah: [], biaya_hari_ini: { terpakai: 0, batas: 40000, mata_uang: 'IDR' } });
    await slots.setKunci('gpt_image', null);
    expect((await mesin.status()).gpt_image).toBe(false);
  });

  it('penilai: text AI reads the local measurements and answers a score; null without a connection', async () => {
    const f = fetchPalsu((p) => {
      if (p.url.endsWith('/v1/chat/completions')) return jawabJson({ choices: [{ message: { content: '{"skor": 77.4, "alasan": "Gerak agak kaku"}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
      return jawabJson({}, 404);
    });
    const { mesin, aiStore } = await siapkan(f.fetch);
    expect(await mesin.penilai({ frames: [], konteks: 'wajah 80' })).toBeNull();
    await aiStore.add({ provider: 'openai', label: 'Teks', model: 'gpt-5', capabilities: ['planner'], base_url: null, priority: 1, enabled: true, prices: { input_per_mtok: 1, output_per_mtok: 1, per_audio_minute: 0 }, api_key: 'sk-proj-PENILAIabcdefgh0007' });
    const r = await mesin.penilai({ frames: acuan(2), konteks: 'wajah 80, gerak 40' });
    expect(r).toEqual({ skor: 77, alasan: 'Gerak agak kaku' });
    expect(f.calls[0]!.json).toMatchObject({ model: 'gpt-5' });
    expect(JSON.stringify(f.calls[0]!.json)).toContain('wajah 80, gerak 40');
  });
});

describe('MT2 konfirmasi biaya + catatan pemakaian', () => {
  it('428 without / unknown / used / changed / expired token; one-time; bound to jenis + selection', async () => {
    const t = await siapkanMt2();
    const k = t.mt2.deps.konfirmasi;
    const lingkup = { item: ['v1/a1', 'v1/a2'] };
    const p = await k.terbit({ jenis: 'adegan', lingkup, jumlah: 2, rincian: '1 variasi × 2 adegan', mesin: 'gpt_image' });
    expect(p).toMatchObject({ jumlah: 2, biaya: 1400, satuan: 'gambar', dalam_batas: true, mata_uang: 'IDR' });
    for (const salah of [undefined, null, 42, 'token-ngawur']) await expect(k.pakai(salah, 'adegan', lingkup)).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    await expect(k.pakai(p.token, 'gerak', lingkup)).rejects.toMatchObject({ status: 428 });
    await expect(k.pakai(p.token, 'adegan', { item: ['v1/a2', 'v1/a1'] })).rejects.toMatchObject({ status: 428 });
    await expect(k.pakai(p.token, 'adegan', { item: ['v1/a1', 'v1/a2'], tambahan: 1 })).rejects.toMatchObject({ status: 428 });
    await expect(k.pakai(p.token, 'adegan', lingkup)).resolves.toMatchObject({ token: p.token });
    await expect(k.pakai(p.token, 'adegan', lingkup)).rejects.toMatchObject({ status: 428, message: expect.stringMatching(/sudah dipakai/) });
    // price unknown → biaya null with a note (never a made-up number)
    const tanpaHarga = await siapkanMt2({ mesin: mesinPalsu({ harga: async () => ({ per_gambar: { otomatis: null, gpt_image: null, nano_9router: null, nano_banana: null }, per_potongan: null, per_potongan_mc: null, batas_harian: null, catatan_video: null }) }) });
    const q = await tanpaHarga.mt2.deps.konfirmasi.terbit({ jenis: 'muka', lingkup: 1, jumlah: 8, rincian: '8 sudut', mesin: 'gpt_image' });
    expect(q.biaya).toBeNull();
    expect(q.catatan).toMatch(/belum diisi/);
  });

  it('token expires after 15 minutes', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-k-'));
    let jam = 1_000_000;
    const biaya = createMt2Biaya({ stateDir: dir, batasHarian: async () => null, now: () => jam });
    const k = createMt2Konfirmasi({ mesin: mesinPalsu(), biaya, now: () => jam });
    const p = await k.terbit({ jenis: 'muka', lingkup: 'x', jumlah: 1, rincian: '1', mesin: 'gpt_image' });
    jam += 15 * 60_000 + 1;
    await expect(k.pakai(p.token, 'muka', 'x')).rejects.toMatchObject({ status: 428, message: expect.stringMatching(/kedaluwarsa/) });
    const lagi = await k.terbit({ jenis: 'muka', lingkup: 'x', jumlah: 1, rincian: '1', mesin: 'gpt_image' });
    jam += 14 * 60_000;
    await expect(k.pakai(lagi.token, 'muka', 'x')).resolves.toBeTruthy();
  });

  it('402 over the daily cap: refused at approval, token survives until the owner raises the cap', async () => {
    const t = await siapkanMt2();
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 1000 });
    const k = t.mt2.deps.konfirmasi;
    const p = await k.terbit({ jenis: 'adegan', lingkup: 'a', jumlah: 2, rincian: '2 gambar', mesin: 'gpt_image' });
    expect(p).toMatchObject({ biaya: 1400, dalam_batas: false, hari_ini: { terpakai: 0, batas: 1000 } });
    await expect(k.pakai(p.token, 'adegan', 'a')).rejects.toMatchObject({ status: 402, code: 'BUDGET_EXCEEDED' });
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 5000 });
    await expect(k.pakai(p.token, 'adegan', 'a')).resolves.toBeTruthy();
  });

  it('ledger: only successful attempts count, per day; cekSatu refuses one item that would pass the cap; no key/prompt in the file', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-b-'));
    let jam = new Date(2026, 11, 15, 10, 0, 0).getTime();
    let batas: number | null = 1000;
    const b = createMt2Biaya({ stateDir: dir, batasHarian: async () => batas, now: () => jam });
    await b.catat({ jenis: 'adegan', project_id: 'p1', brand_id: 'b1', mesin: 'gpt_image', model: 'gpt-image-1', ok: true, biaya: 600 });
    await b.catat({ jenis: 'adegan', project_id: 'p1', brand_id: 'b1', mesin: 'gpt_image', model: null, ok: false, biaya: 9999 });
    expect(await b.hariIni()).toEqual({ terpakai: 600, batas: 1000 });
    await expect(b.cekSatu(400)).resolves.toBeUndefined();
    await expect(b.cekSatu(401)).rejects.toMatchObject({ status: 402, code: 'BUDGET_EXCEEDED' });
    await expect(b.cekSatu(null)).rejects.toMatchObject({ status: 409, code: 'PRECONDITION' }); // unknown price is not free
    batas = null;
    await expect(b.cekSatu(9_999_999)).resolves.toBeUndefined();
    jam += 24 * 3600_000;
    expect((await b.hariIni()).terpakai).toBe(0);
    const baris = (await fsp.readFile(path.join(dir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n');
    expect(baris).toHaveLength(2);
    expect(JSON.parse(baris[1]!)).toMatchObject({ ok: false, biaya: 0 });
    expect(baris.join('')).not.toMatch(/prompt|key|sk-/i);
  });
});
