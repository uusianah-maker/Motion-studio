import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openAiStore } from '../src/ai/store.js';
import { openImageAiStore } from '../src/ai/imageAi.js';
import type { Mt2Berkas } from '../src/mt2/kontrak.js';
import { createMt2Mesin } from '../src/mt2/mesin.js';
import { ALAMAT_9ROUTER, MODEL_9ROUTER, MODEL_NANO_9ROUTER, openMt2Slot, rapikanAlamat } from '../src/mt2/slot.js';
import { fetchPalsu, jawabJson, polosPng, wajahPng } from './mt2/gambar-uji.js';

const KUNCI = 'sk-9router-RAHASIA-abcdefgh4444';
const acuan = (n: number): Mt2Berkas[] => Array.from({ length: n }, (_, i) => ({ name: `a${i}.png`, bytes: wajahPng(i), mime: 'image/png' }));

async function siapkan(fetchImpl: typeof fetch) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-9r-'));
  const secret = '77'.repeat(32);
  const imageAi = await openImageAiStore(dir, secret);
  const aiStore = await openAiStore(dir, secret);
  const slots = await openMt2Slot({ stateDir: dir, secretKeyEnv: secret, imageAi, aiStore });
  await slots.atur('gpt_image', { penyedia: '9router' });
  await slots.setKunci('gpt_image', KUNCI);
  const mesin = createMt2Mesin({ slots, imageAi, aiStore, fetchImpl, sleep: async () => undefined });
  return { dir, slots, mesin };
}

describe('MT2 GPT Image lewat 9router (fetch palsu, tanpa biaya)', () => {
  it('rapikanAlamat: http hanya PC ini / jaringan kantor, selain itu https; /v1 dan garis miring dibuang', () => {
    expect(rapikanAlamat('http://127.0.0.1:20128/')).toBe('http://127.0.0.1:20128');
    expect(rapikanAlamat('http://localhost:20128/v1')).toBe('http://localhost:20128');
    expect(rapikanAlamat('http://192.168.1.20:20128')).toBe('http://192.168.1.20:20128');
    expect(rapikanAlamat('https://router.contoh.id/v1/')).toBe('https://router.contoh.id');
    expect(rapikanAlamat('http://router.contoh.id')).toBeNull();
    expect(rapikanAlamat('http://user:pw@127.0.0.1:20128')).toBeNull();
    expect(rapikanAlamat('ftp://127.0.0.1')).toBeNull();
    expect(rapikanAlamat('bukan alamat')).toBeNull();
  });

  it('slot memakai alamat + model bawaan, kunci tidak pernah tampil', async () => {
    const { slots } = await siapkan(fetchPalsu(() => jawabJson({ error: 'prompt kosong' }, 400)).fetch);
    const v = await slots.view('gpt_image');
    expect(v).toMatchObject({ penyedia: '9router', model: MODEL_9ROUTER, alamat: ALAMAT_9ROUTER, asal_kunci: 'sendiri' });
    expect(JSON.stringify(v)).not.toContain('RAHASIA');
  });

  it('tes koneksi: permintaan kosong ke jalur gambar; 400 = kunci diterima, 401 = ditolak', async () => {
    const ok = fetchPalsu(() => jawabJson({ error: 'missing prompt' }, 400));
    const a = await siapkan(ok.fetch);
    const v = await a.slots.tes('gpt_image', { fetchImpl: ok.fetch });
    expect(v.status).toBe('tersambung');
    expect(ok.calls.at(-1)).toMatchObject({ url: `${ALAMAT_9ROUTER}/v1/images/generations`, method: 'POST' });
    expect(ok.calls.at(-1)!.json).toEqual({});
    const tolak = fetchPalsu(() => jawabJson({ error: 'unauthorized' }, 401));
    const v2 = await a.slots.tes('gpt_image', { fetchImpl: tolak.fetch });
    expect(v2.status).toBe('gagal');
    expect(v2.pesan).toContain('ditolak');
  });

  it('buat gambar: JSON ke alamat yang dipilih, semua acuan sebagai data URI, model dari slot', async () => {
    const hasil = polosPng(5, 6, 7);
    const f = fetchPalsu(() => jawabJson({ data: [{ b64_json: hasil.toString('base64') }] }));
    const { slots, mesin } = await siapkan(f.fetch);
    await slots.atur('gpt_image', { alamat: 'http://192.168.1.20:20128', model: 'cx/gpt-image-2.5' });
    const r = await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'same person', acuan: acuan(3), ukuran: '1024x1536' });
    expect(r.model).toBe('cx/gpt-image-2.5');
    expect(r.bytes.equals(hasil)).toBe(true);
    const c = f.calls.at(-1)!;
    expect(c).toMatchObject({ url: 'http://192.168.1.20:20128/v1/images/generations', method: 'POST' });
    expect(c.headers.authorization).toBe(`Bearer ${KUNCI}`);
    expect(c.json).toMatchObject({ model: 'cx/gpt-image-2.5', size: '1024x1536', n: 1 });
    expect(c.json!.prompt).toMatch(/^same person\n\nVertical portrait orientation, tall 2:3 frame/);
    expect((c.json!.images as string[]).length).toBe(3);
    expect((c.json!.images as string[])[0]).toMatch(/^data:image\/png;base64,/);
  });

  it('harga tidak perlu diisi: kosong dihitung Rp 0, tidak memblokir', async () => {
    const { mesin } = await siapkan(fetchPalsu(() => jawabJson({}, 400)).fetch);
    const h = await mesin.harga();
    expect(h.per_gambar).toEqual({ otomatis: 0, gpt_image: 0, nano_9router: 0, nano_banana: 0 });
    expect(h.per_potongan).toBe(0);
  });

  it('nama model tanpa awalan (sisa penyedia lama) diganti model Codex; ganti penyedia mengosongkan model lama', async () => {
    const f = fetchPalsu(() => jawabJson({ data: [{ b64_json: polosPng(1, 1, 1).toString('base64') }] }));
    const { slots, mesin } = await siapkan(f.fetch);
    await slots.atur('gpt_image', { model: 'gpt-image-2' });
    expect((await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: [], ukuran: '1024x1024' })).model).toBe(MODEL_9ROUTER);
    await slots.atur('gpt_image', { penyedia: 'apimart' });
    await slots.atur('gpt_image', { model: 'gpt-image-2' });
    await slots.atur('gpt_image', { penyedia: '9router' });
    expect((await slots.view('gpt_image')).model).toBe(MODEL_9ROUTER);
  });

  it('9router tidak kenal modelnya → pesan jelas soal nama model', async () => {
    const f = fetchPalsu(() => jawabJson({ error: { message: 'No credentials for provider: openai' } }, 400));
    const { slots, mesin } = await siapkan(f.fetch);
    await slots.atur('gpt_image', { model: 'cx/salah' });
    const e = (await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: [], ukuran: '1024x1024' }).then(() => new Error('tidak gagal'), (x: unknown) => x)) as Error;
    expect(e.message).toContain('Nama model "cx/salah" tidak dikenali 9router');
  });

  it('403 dari akun AI di belakang 9router tidak disebut "kunci ditolak" (kejadian 25 Des)', async () => {
    const google = '[antigravity/gemini-3.1-flash-image] [403]: { "error": { "code": 403, "message": "This service has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product.", "status": "PERMISSION_DENIED" } }';
    const pesan = async (isi: string, status: number) => {
      const { mesin } = await siapkan(fetchPalsu(() => jawabJson({ error: { message: isi } }, status)).fetch);
      return ((await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: [], ukuran: '1024x1024' }).then(() => new Error('tidak gagal'), (x: unknown) => x)) as Error).message;
    };
    const a = await pesan(google, 403);
    expect(a).toContain('Akun Google di 9router dinonaktifkan');
    expect(a).not.toMatch(/Kunci|Terms/);
    expect(await pesan('[codex/gpt-image-2] [401]: token expired', 401)).toMatch(/^Akun ChatGPT di 9router ditolak penyedianya \(HTTP 401\)/);
    expect(await pesan('API key required for remote API access', 401)).toMatch(/^Kunci 9router ditolak/);
  });

  it('kunci ditolak → pesan Indonesia tanpa kunci', async () => {
    const f = fetchPalsu(() => jawabJson({ error: { message: `Invalid API key ${KUNCI}` } }, 401));
    const { mesin } = await siapkan(f.fetch);
    const e = (await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: [], ukuran: '1024x1024' }).then(() => new Error('tidak gagal'), (x: unknown) => x)) as Error;
    expect(e.message).toContain('9router');
    expect(e.message).not.toContain('RAHASIA');
  });
});

describe('MT2 Nano Banana 3 lewat 9router (22 Des, fetch palsu)', () => {
  it('tanpa kunci sendiri memakai kunci + alamat 9router dari slot GPT Image; belum dites = belum dianggap siap', async () => {
    const { slots, mesin } = await siapkan(fetchPalsu(() => jawabJson({}, 400)).fetch);
    await slots.atur('gpt_image', { alamat: 'http://192.168.1.20:20128' });
    expect(await slots.view('nano_9router')).toMatchObject({ penyedia: '9router', model: MODEL_NANO_9ROUTER, alamat: 'http://192.168.1.20:20128', asal_kunci: 'pinjam', status: 'belum_dites' });
    expect((await mesin.status()).nano_9router).toBe(false);
    await slots.atur('gpt_image', { penyedia: 'openai' });
    expect(await slots.view('nano_9router')).toMatchObject({ asal_kunci: 'tidak_ada', status: 'belum_diisi' });
  });

  it('tes: akun Google belum ada di 9router = gagal dengan pesan jelas; sudah ada = tersambung', async () => {
    const jawab = (ids: string[]) => fetchPalsu((c) => (c.url.endsWith('/v1/models/image') ? jawabJson({ data: ids.map((id) => ({ id })) }) : jawabJson({ error: 'missing prompt' }, 400)));
    const { slots, mesin } = await siapkan(jawab([]).fetch);
    const v = await slots.tes('nano_9router', { fetchImpl: jawab(['cx/gpt-image-2']).fetch });
    expect(v.status).toBe('gagal');
    expect(v.pesan).toContain('akun Google (ag) belum tersambung');
    expect((await slots.tes('nano_9router', { fetchImpl: jawab(['cx/gpt-image-2', 'ag/gemini-3.1-flash-image']).fetch })).status).toBe('tersambung');
    expect((await mesin.status()).nano_9router).toBe(true);
  });

  it('buat gambar: model Google, semua acuan terkirim, bentuk 9:16; GPT Image tidak berubah', async () => {
    const f = fetchPalsu(() => jawabJson({ data: [{ b64_json: polosPng(5, 6, 7).toString('base64') }] }));
    const { mesin } = await siapkan(f.fetch);
    const r = await mesin.buatGambar({ mesin: 'nano_9router', prompt: 'p', acuan: acuan(8), ukuran: '1024x1536' });
    expect(r.model).toBe(MODEL_NANO_9ROUTER);
    expect(f.calls.at(-1)!.json).toMatchObject({ model: MODEL_NANO_9ROUTER, prompt: 'p', aspect_ratio: '9:16' });
    expect((f.calls.at(-1)!.json!.images as string[]).length).toBe(8);
    await mesin.buatGambar({ mesin: 'gpt_image', prompt: 'p', acuan: [], ukuran: '1024x1536' });
    expect(f.calls.at(-1)!.json).toMatchObject({ model: MODEL_9ROUTER, quality: 'high' });
    expect(f.calls.at(-1)!.json).not.toHaveProperty('aspect_ratio');
  });

  it('akun Google belum tersambung saat membuat → pesan Indonesia yang bisa ditindaklanjuti', async () => {
    const { mesin } = await siapkan(fetchPalsu(() => jawabJson({ error: { message: 'No credentials for provider: antigravity' } }, 400)).fetch);
    await expect(mesin.buatGambar({ mesin: 'nano_9router', prompt: 'p', acuan: [], ukuran: '1024x1024' })).rejects.toThrow('Akun Google belum tersambung di 9router');
  });
});
