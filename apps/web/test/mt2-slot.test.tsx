import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/api';
import { createDemoMt2 } from '../src/demo/mockMt2';
import { SLOT_STATUS, ketSlot } from '../src/views/mt2/KunciApi';
import type { Mt2SlotView } from '../src/mt2Api';

const KUNCI = 'sk-RAHASIA-uji-1234567890-abcdWXYZ';
const slot = (o: Partial<Mt2SlotView> = {}): Mt2SlotView => ({ slot: 'gpt_image', penyedia: 'openai', model: 'gpt-image-1', key_hint: '…WXYZ', asal_kunci: 'sendiri', status: 'tersambung', pesan: null, dites_at: 1, harga: 1300, catatan: null, ...o });

afterEach(() => vi.unstubAllGlobals());

describe('Kunci API: what the screen says about a slot', () => {
  it('shows only the hint of the key and where the key comes from', () => {
    const t = ketSlot(slot());
    expect(t).toContain('kunci sendiri');
    expect(t).toContain('…WXYZ');
    expect(t).not.toContain('sk-');
    expect(ketSlot(slot({ asal_kunci: 'pinjam', key_hint: null }))).toContain('memakai kunci yang sudah ada');
    expect(ketSlot(slot({ asal_kunci: 'tidak_ada', key_hint: null, model: null, penyedia: null }))).toBe('belum ada kunci');
  });
  it('has an everyday Indonesian word for every status', () => {
    expect(Object.values(SLOT_STATUS).map((s) => s.teks)).toEqual(['belum diisi', 'belum dites', '✓ tersambung', '✕ gagal']);
  });
});

describe('Kunci API: the client sends the paste to the right place (fake fetch, no AI)', () => {
  it('POSTs the pasted key to the slot and reads back only a hint', async () => {
    const dipanggil: { url: string; method: string; body: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        dipanggil.push({ url, method: String(init.method), body: String(init.body ?? '') });
        return new Response(JSON.stringify({ slot: slot({ key_hint: '…WXYZ' }) }), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    const api = createApi('tok');
    const s = await api.mt2.slotKunci('gpt_image', KUNCI);
    expect(dipanggil).toHaveLength(1);
    expect(dipanggil[0]).toMatchObject({ url: '/api/ai/mt2-slot/gpt_image/kunci', method: 'POST' });
    expect(JSON.parse(dipanggil[0]?.body ?? '{}')).toEqual({ api_key: KUNCI });
    expect(s.status).toBe('tersambung');
    expect(JSON.stringify(s)).not.toContain(KUNCI);
  });
  it('turns a 501 from a half-built server into a recognisable error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'NOT_IMPLEMENTED', message: 'Slot kunci belum dibuat' } }), { status: 501 })));
    await expect(createApi('tok').mt2.slot()).rejects.toMatchObject({ status: 501, code: 'NOT_IMPLEMENTED' });
  });
});

describe('Kunci API: demo fake (paste → saved + tested, key never kept)', () => {
  it('saves the paste at once, keeps only the last 4 letters and tests it', async () => {
    const mt2 = createDemoMt2();
    const s = await mt2.slotKunci('penilai', KUNCI);
    expect(s).toMatchObject({ status: 'tersambung', asal_kunci: 'sendiri', key_hint: 'WXYZ' });
    const semua = JSON.stringify([await mt2.slot(), await mt2.mesin(), s]);
    expect(semua).not.toContain(KUNCI);
    expect(semua).not.toContain('RAHASIA');
    expect((await mt2.mesin()).penilai).toBe(true);
  });
  it('refuses a key that is obviously too short and clears a key on request', async () => {
    const mt2 = createDemoMt2();
    await expect(mt2.slotKunci('penilai', 'abc')).rejects.toMatchObject({ status: 422 });
    await mt2.slotKunci('penilai', KUNCI);
    const kosong = await mt2.slotKunci('penilai', null);
    expect(kosong).toMatchObject({ status: 'belum_diisi', key_hint: null });
  });
  it('saves price, note and the daily cap, and rejects a negative cap', async () => {
    const mt2 = createDemoMt2();
    const s = await mt2.slotAtur('omni', { harga: 450, catatan: 'Paket s/d 24 Des' });
    expect(s).toMatchObject({ harga: 450, catatan: 'Paket s/d 24 Des' });
    expect((await mt2.slotBatas(100_000)).batas_harian).toBe(100_000);
    expect((await mt2.slotBatas(null)).batas_harian).toBeNull();
    await expect(mt2.slotBatas(-5)).rejects.toMatchObject({ status: 422 });
  });
  it('refuses to test a slot with no key', async () => {
    const mt2 = createDemoMt2();
    await expect(mt2.slotTes('penilai')).rejects.toMatchObject({ status: 422 });
  });
});
