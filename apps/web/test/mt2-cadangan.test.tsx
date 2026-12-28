import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MT2_MAKS_CADANGAN } from '../../../packages/core/dist/storage/mt2.js';
import { createApi, type Api } from '../src/api';
import { createDemoMt2 } from '../src/demo/mockMt2';
import type { Mt2KunciCadangan, Mt2SlotView } from '../src/mt2Api';
import { KunciCadangan, cadanganDariForm, formCadangan, ubahanCadangan } from '../src/views/mt2/KunciApi';

const KUNCI = 'sk-RAHASIA-uji-1234567890-abcdWXYZ';
const cad = (o: Partial<Mt2KunciCadangan> = {}): Mt2KunciCadangan => ({ id: 'a', nama: 'Kantor', alamat: 'http://10.0.0.2:20128', model: 'cx/gpt-image-2', key_hint: '…WXYZ', aktif: true, status: 'tersambung', pesan: null, dites_at: 1, ...o });
const utama = (o: Partial<Mt2SlotView> = {}): Mt2SlotView => ({ slot: 'gpt_image', penyedia: '9router', model: 'cx/gpt-image-2', alamat: 'http://127.0.0.1:20128', key_hint: null, asal_kunci: 'sendiri', status: 'tersambung', pesan: null, dites_at: 1, harga: 0, catatan: null, ...o });
const tampil = (daftar: Mt2KunciCadangan[], readOnly = false) => renderToStaticMarkup(<KunciCadangan api={{} as Api} daftar={daftar} utama={utama()} readOnly={readOnly} onDaftar={() => undefined} />);
const tombol = (html: string, awal: string) => [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0]).filter((b) => b.includes(`aria-label="${awal}`));

afterEach(() => vi.unstubAllGlobals());

describe('Kunci 9router cadangan: screen', () => {
  it('warns only on a spare that holds the main key, and names the AI in everyday words', () => {
    const html = tampil([cad({ sama_utama: true, model: 'ag/gemini-nano-banana-3' }), cad({ id: 'b' })]);
    expect(html.match(/sama dengan kunci utama/g)).toHaveLength(1);
    expect(html).toContain('Google Gemini');
    expect(html).toContain('ChatGPT');
  });
  it('lists the spares in order with hint, address, model, status and message', () => {
    const html = tampil([cad(), cad({ id: 'b', nama: 'Rumah', aktif: false, status: 'gagal', pesan: 'Kunci ditolak' })]);
    for (const t of ['Kantor', 'Rumah', '…WXYZ', 'http://10.0.0.2:20128', 'cx/gpt-image-2', '✓ tersambung', '✕ gagal', 'Kunci ditolak', 'dimatikan', 'Matikan', 'Nyalakan', 'Tes', '＋ Tambah kunci cadangan', 'dari atas ke bawah']) expect(html).toContain(t);
    expect(html).not.toContain('……');
    expect(tombol(html, 'Naik')[0]).toContain('disabled');
    expect(tombol(html, 'Naik')[1]).not.toContain('disabled');
    expect(tombol(html, 'Turun')[1]).toContain('disabled');
    expect(html).not.toContain('Ya, hapus');
  });
  it('disables every button when read only', () => {
    const semua = tampil([cad(), cad({ id: 'b' })], true).match(/<button[^>]*>/g) ?? [];
    expect(semua.length).toBeGreaterThan(5);
    expect(semua.every((b) => b.includes('disabled'))).toBe(true);
  });
  it('stops adding at the limit and says why', () => {
    const html = tampil(Array.from({ length: MT2_MAKS_CADANGAN }, (_, i) => cad({ id: `c${i}` })));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>＋ Tambah kunci cadangan/);
    expect(html).toContain(`Sudah ${MT2_MAKS_CADANGAN} kunci cadangan`);
  });
  it('prefills address and model only from a 9router main slot', () => {
    expect(formCadangan(utama())).toEqual({ id: null, nama: '', alamat: 'http://127.0.0.1:20128', model: 'cx/gpt-image-2' });
    expect(formCadangan(utama({ model: 'gpt-image-2' })).model).toBe('');
    expect(formCadangan(utama({ penyedia: 'openai', model: 'gpt-image-1' }))).toEqual({ id: null, nama: '', alamat: '', model: '' });
  });
  it('sends a new spare trimmed, and only the changed fields of an old one', () => {
    expect(cadanganDariForm({ id: null, nama: ' ', alamat: ' https://r.id ', model: '' }, ` ${KUNCI} `)).toEqual({ nama: null, api_key: KUNCI, alamat: 'https://r.id', model: null });
    const f = { id: 'a', nama: 'Kantor', alamat: 'http://10.0.0.2:20128', model: 'cx/gpt-image-2' };
    expect(ubahanCadangan(cad(), f, '')).toEqual({});
    expect(ubahanCadangan(cad(), { ...f, alamat: 'https://r.id', nama: 'Baru' }, KUNCI)).toEqual({ nama: 'Baru', api_key: KUNCI, alamat: 'https://r.id' });
  });
});

describe('Kunci 9router cadangan: client (fake fetch)', () => {
  it('calls the four routes', async () => {
    const dipanggil: [string, string, unknown][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        dipanggil.push([String(init.method), url, JSON.parse(String(init.body))]);
        return new Response(JSON.stringify({ cadangan: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    const api = createApi('tok').mt2;
    await api.cadanganBaru({ api_key: KUNCI });
    await api.cadanganAtur('a b', { geser: 'naik' });
    await api.cadanganTes('x');
    await api.cadanganHapus('x');
    expect(dipanggil).toEqual([
      ['POST', '/api/ai/mt2-slot/cadangan', { api_key: KUNCI }],
      ['POST', '/api/ai/mt2-slot/cadangan/a%20b/atur', { geser: 'naik' }],
      ['POST', '/api/ai/mt2-slot/cadangan/x/tes', {}],
      ['POST', '/api/ai/mt2-slot/cadangan/x/hapus', {}],
    ]);
  });
});

describe('Kunci 9router cadangan: demo fake', () => {
  it('starts with two samples and adds, moves, switches and removes without keeping the key', async () => {
    const mt2 = createDemoMt2();
    expect((await mt2.slot()).cadangan).toHaveLength(2);
    let d = await mt2.cadanganBaru({ api_key: KUNCI, alamat: 'http://10.0.0.9:20128/v1/' });
    const baru = d.cadangan[2];
    expect(baru).toMatchObject({ key_hint: '…WXYZ', alamat: 'http://10.0.0.9:20128', model: 'cx/gpt-image-2', status: 'tersambung', aktif: true });
    const id = baru?.id ?? '';
    d = await mt2.cadanganAtur(id, { geser: 'naik' });
    expect(d.cadangan[1]?.id).toBe(id);
    d = await mt2.cadanganAtur(id, { aktif: false });
    expect(d.cadangan[1]?.aktif).toBe(false);
    d = await mt2.cadanganTes(id);
    expect(JSON.stringify(d)).not.toContain('RAHASIA');
    d = await mt2.cadanganHapus(id);
    expect(d.cadangan.map((c) => c.id)).not.toContain(id);
    await expect(mt2.cadanganTes(id)).rejects.toMatchObject({ status: 404 });
    await expect(mt2.cadanganBaru({ api_key: 'abc' })).rejects.toMatchObject({ status: 422 });
  });
});
