import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMt2Mesin } from '../src/mt2/mesin.js';
import { openMt2Slot } from '../src/mt2/slot.js';
import type { Mt2SlotDaftar, Mt2SlotView } from '../src/mt2/kontrak.js';
import { fetchPalsu, jawabJson } from './mt2/gambar-uji.js';
import { siapkanMt2 } from './mt2/bantu.js';

const KUNCI = 'sk-proj-RAHASIAtesabcdefghij9876';
const KUNCI_BELI = 'beli-RAHASIAbeliapi-key-5555';
const daftarModel = (ids: string[]) => jawabJson({ data: ids.map((id) => ({ id })) });

/** Fake providers by address. */
const penyediaPalsu = (ubah: Record<string, string[] | number> = {}) =>
  fetchPalsu((p) => {
    for (const [awalan, v] of Object.entries(ubah)) if (p.url.startsWith(awalan)) return typeof v === 'number' ? jawabJson({ error: { message: `penolakan ${p.headers.authorization ?? ''}` } }, v) : daftarModel(v);
    if (p.url === 'https://api.openai.com/v1/models') return daftarModel(['gpt-4o', 'gpt-image-1', 'gpt-image-1.5']);
    if (p.url === 'https://api.apimart.ai/v1/models') return daftarModel(['gpt-image-2', 'gpt-5']);
    if (p.url === 'https://beliapi.com/v1/models') return daftarModel(['nano-banana-2.1', 'omni-1.2']);
    return jawabJson({ error: 'tak dikenal' }, 404);
  });

describe('MT2 slot kunci API', () => {
  it('starts empty: every slot, nothing connected, header pills all off', async () => {
    const t = await siapkanMt2();
    const d = await t.panggil<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot');
    expect(d.slot.map((s) => s.slot)).toEqual(['gpt_image', 'nano_9router', 'nano_banana', 'omni', 'motion_control', 'penilai']);
    expect(d.slot.every((s) => s.asal_kunci === 'tidak_ada' && s.status === 'belum_diisi' && s.key_hint === null)).toBe(true);
    expect(d.batas_harian).toBeNull();
    expect(d.hari_ini).toEqual({ terpakai: 0, batas: null });
  });

  it('paste → tested at once (model list only), shows the last 4 characters, sealed on disk', async () => {
    const f = penyediaPalsu();
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    const r = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: KUNCI });
    expect(r.slot).toMatchObject({ slot: 'gpt_image', penyedia: 'openai', asal_kunci: 'sendiri', status: 'tersambung', key_hint: '…9876', model: 'gpt-image-1.5' });
    // Only the free model list was called, with the pasted key as Bearer
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ url: 'https://api.openai.com/v1/models', method: 'GET' });
    expect(f.calls[0]!.headers.authorization).toBe(`Bearer ${KUNCI}`);
    expect(f.calls.some((c) => /images|generations|edits/.test(c.url))).toBe(false);

    const isi = await fsp.readFile(path.join(t.stateDir, 'mt2-slot.json'), 'utf8');
    expect(isi).toContain('"sealed_key": "v1.');
    expect(isi).not.toContain(KUNCI);
    expect(isi).not.toContain('RAHASIAtes');
    // the old files are untouched (no AI gambar file was created by this module)
    await expect(fsp.stat(path.join(t.stateDir, 'ai-gambar.json'))).rejects.toThrow();
  });

  it('the sealed file is unreadable with another server secret (fails closed)', async () => {
    const f = penyediaPalsu();
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    await t.panggil('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: KUNCI });
    await t.mt2.slots.flush();
    const lain = '55'.repeat(32);
    await expect(openMt2Slot({ stateDir: t.stateDir, secretKeyEnv: lain, imageAi: t.imageAi, aiStore: t.aiStore })).rejects.toThrow(/tidak bisa dibuka/);
    // and with the right secret it opens and still has the key
    const ok = await openMt2Slot({ stateDir: t.stateDir, secretKeyEnv: '44'.repeat(32), imageAi: t.imageAi, aiStore: t.aiStore });
    expect(await ok.kunciUntuk('gpt_image')).toBe(KUNCI);
  });

  it('apimart: provider chosen with "atur"; a key without image model access shows as failed', async () => {
    const f = penyediaPalsu({ 'https://api.apimart.ai/v1/models': ['gpt-5'] });
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    const a = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/gpt_image/atur', { penyedia: 'apimart', harga: 650, catatan: 'Paket unlimited s/d 24 Des 2026' });
    expect(a.slot).toMatchObject({ penyedia: 'apimart', harga: 650, catatan: 'Paket unlimited s/d 24 Des 2026', status: 'belum_diisi' });
    const r = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: 'am-key-RAHASIAapimart-7777' });
    expect(f.calls[0]!.url).toBe('https://api.apimart.ai/v1/models');
    expect(r.slot).toMatchObject({ penyedia: 'apimart', status: 'gagal', harga: 650 });
    expect(r.slot.pesan).toMatch(/model gambar/);
  });

  it('beliapi: Nano Banana and Omni are checked for their own model in the account list', async () => {
    const f = penyediaPalsu({ 'https://beliapi.com/v1/models': ['nano-banana-2.1'] });
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    const n = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/nano_banana/kunci', { api_key: KUNCI_BELI });
    expect(n.slot).toMatchObject({ penyedia: 'beliapi', status: 'tersambung', model: 'nano-banana-2.1' });
    // omni has no own key: it borrows the Nano Banana one, and its test says Omni is not active in this account
    const o = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/omni/tes', {});
    expect(o.slot).toMatchObject({ asal_kunci: 'pinjam', penyedia: 'beliapi', status: 'gagal', key_hint: '…5555' });
    expect(o.slot.pesan).toMatch(/Omni/);
  });

  it('borrows: gpt_image ← "AI gambar" (openai/apimart), nano_banana + omni ← "AI gambar" (beliapi); old files untouched', async () => {
    const t = await siapkanMt2();
    await t.imageAi.setKey('sk-proj-PINJAMANabcdefgh4321');
    let d = await t.panggil<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot');
    const by = (s: string) => d.slot.find((x) => x.slot === s)!;
    expect(by('gpt_image')).toMatchObject({ asal_kunci: 'pinjam', penyedia: 'openai', key_hint: '…4321' });
    expect(by('nano_banana').asal_kunci).toBe('tidak_ada');
    expect(by('omni').asal_kunci).toBe('tidak_ada');
    expect(await t.mt2.slots.kunciUntuk('gpt_image')).toBe('sk-proj-PINJAMANabcdefgh4321');
    const mesin = createMt2Mesin({ slots: t.mt2.slots, imageAi: t.imageAi, aiStore: t.aiStore });
    expect(await mesin.status()).toMatchObject({ gpt_image: true, nano_banana: false, omni: false });

    // switch "AI gambar" to beliapi: the roles swap
    await t.imageAi.setConfig({ provider: 'beliapi', endpoint: null, model: null, budget: { amount: null, currency: 'IDR' } });
    d = await t.panggil<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot');
    expect(by('gpt_image').asal_kunci).toBe('tidak_ada');
    expect(by('nano_banana')).toMatchObject({ asal_kunci: 'pinjam', penyedia: 'beliapi' });
    expect(by('omni')).toMatchObject({ asal_kunci: 'pinjam', penyedia: 'beliapi', model: 'omni-1.2' });
    expect(t.imageAi.raw().provider).toBe('beliapi'); // not changed by us
  });

  it('penilai borrows the text connection of "Tempel API key"', async () => {
    const f = penyediaPalsu();
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    expect((await t.panggil<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot')).slot.find((s) => s.slot === 'penilai')!.asal_kunci).toBe('tidak_ada');
    const c = await t.aiStore.add({
      provider: 'openai',
      label: 'OpenAI utama',
      model: 'gpt-5',
      capabilities: ['planner'],
      base_url: null,
      priority: 1,
      enabled: true,
      prices: { input_per_mtok: 1, output_per_mtok: 1, per_audio_minute: 0 },
      api_key: 'sk-proj-TEKSabcdefghijkl0000',
    });
    const s = (await t.panggil<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot')).slot.find((x) => x.slot === 'penilai')!;
    expect(s).toMatchObject({ asal_kunci: 'pinjam', penyedia: 'OpenAI utama', model: 'gpt-5', key_hint: '…0000' });
    expect((await createMt2Mesin({ slots: t.mt2.slots, imageAi: t.imageAi, aiStore: t.aiStore }).status()).penilai).toBe(true);
    // choose it explicitly + test it (model list only)
    const a = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/penilai/atur', { penyedia: c.connection_id });
    expect(a.slot.asal_kunci).toBe('pinjam');
    const tes = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/penilai/tes', {});
    expect(tes.slot.status).toBe('tersambung');
    expect(f.calls.every((x) => x.method === 'GET' && x.url.endsWith('/v1/models'))).toBe(true);
    await expect(t.panggil('POST', '/api/ai/mt2-slot/penilai/atur', { penyedia: 'conn_tidak_ada' })).rejects.toMatchObject({ status: 422 });
  });

  it('rejected key and network failure: Indonesian message, the key is nowhere in answers or errors', async () => {
    const semua: unknown[] = [];
    const f1 = penyediaPalsu({ 'https://api.openai.com/v1/models': 401 });
    const t1 = await siapkanMt2({ fetchImpl: f1.fetch });
    semua.push(await t1.panggil('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: KUNCI }));
    const v = (semua[0] as { slot: Mt2SlotView }).slot;
    expect(v).toMatchObject({ status: 'gagal' });
    expect(v.pesan).toMatch(/ditolak/);

    const f2 = fetchPalsu(() => {
      throw new Error(`connect ECONNREFUSED while sending ${KUNCI}`);
    });
    const t2 = await siapkanMt2({ fetchImpl: f2.fetch });
    semua.push(await t2.panggil('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: KUNCI }));
    semua.push(await t2.panggil('GET', '/api/ai/mt2-slot'));
    // bad paste values are refused without echoing them
    for (const salah of ['pendek', 'ada spasi di dalam kunci ini', 12345]) {
      const e = await t2.panggil('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: salah }).catch((x: unknown) => x);
      expect(e).toMatchObject({ status: 422 });
      semua.push((e as Error).message);
    }
    const teks = JSON.stringify(semua);
    expect(teks).not.toContain(KUNCI);
    expect(teks).not.toContain('RAHASIAtes');
    expect(teks).not.toContain('Bearer');
    expect(teks).toContain('…9876');
  });

  it('test without any key is refused; clearing a key goes back to empty; unknown slot is 404', async () => {
    const f = penyediaPalsu();
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    await expect(t.panggil('POST', '/api/ai/mt2-slot/omni/tes', {})).rejects.toMatchObject({ status: 422 });
    await t.panggil('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: KUNCI });
    const k = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/gpt_image/kunci', { api_key: null });
    expect(k.slot).toMatchObject({ asal_kunci: 'tidak_ada', status: 'belum_diisi', key_hint: null });
    expect(await t.mt2.slots.kunciUntuk('gpt_image')).toBeNull();
    await expect(t.panggil('POST', '/api/ai/mt2-slot/lain/tes', {})).rejects.toMatchObject({ status: 404 });
  });

  it('daily cap: saved, validated, and shown with today\'s spend; prices feed the engine price list', async () => {
    const t = await siapkanMt2();
    const d = await t.panggil<Mt2SlotDaftar>('POST', '/api/ai/mt2-slot/batas', { batas_harian: 50000 });
    expect(d).toMatchObject({ batas_harian: 50000, hari_ini: { terpakai: 0, batas: 50000 } });
    expect(await t.mt2.slots.batasHarian()).toBe(50000);
    await expect(t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: -5 })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 'banyak' })).rejects.toMatchObject({ status: 422 });
    await t.mt2.deps.biaya.catat({ jenis: 'adegan', project_id: 'p1', brand_id: 'b1', mesin: 'gpt_image', model: 'x', ok: true, biaya: 1200 });
    expect((await t.panggil<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot')).hari_ini).toEqual({ terpakai: 1200, batas: 50000 });
    // invalid settings
    await expect(t.panggil('POST', '/api/ai/mt2-slot/gpt_image/atur', { penyedia: 'beliapi' })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', '/api/ai/mt2-slot/omni/atur', { penyedia: 'openai' })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', '/api/ai/mt2-slot/omni/atur', { harga: -1 })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', '/api/ai/mt2-slot/omni/atur', { rahasia: 1 })).rejects.toMatchObject({ status: 400 });
    const o = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/omni/atur', { harga: 2500, catatan: 'Paket unlimited' });
    expect(o.slot).toMatchObject({ harga: 2500, catatan: 'Paket unlimited' });
  });
});
