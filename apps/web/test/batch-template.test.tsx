// Template Batch Remix (17 Des): kartu di halaman, contoh hasil, klien API, mock demo.
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/api';
import type { TemplateItem } from '../src/api';
import { createDemoApi } from '../src/demo/mockApi';
import { ContohHasil, templateCocok } from '../src/views/BatchTemplate';
import { TEMPLATE_LOGO_LABEL, ringkasTemplate } from '../../../packages/core/dist/storage/templateTeks.js';

afterEach(() => vi.unstubAllGlobals());
const baca = (f: string) => readFileSync(new URL(`../src/views/${f}`, import.meta.url), 'utf8');
const R = { media_id: 'm_1', version_id: 'v_1' };
const item = (o: Partial<TemplateItem>): TemplateItem => ({ id: 'bawaan-x', nama: 'X', bawaan: true, logo: 'akhir', penutup: R, nama_penutup: 'P', penutup_hilang: false, ringkas: '', dibuat_at: null, ...o });

describe('kartu Template: pilihan dan contoh hasil', () => {
  it('pilihan logo memakai kata sehari-hari sesuai contoh owner', () => {
    expect(Object.values(TEMPLATE_LOGO_LABEL)).toEqual(['Tidak ada', 'Sepanjang video', 'Hingga footage terakhir', 'Di akhir video', 'Sepanjang + di akhir']);
  });
  it('kalimat penjelasan menyebut logo dan penutup, tanpa istilah teknis', () => {
    expect(ringkasTemplate('akhir', true)).toBe('Video narasi seperti biasa, lalu video penutup dengan logo besar di bagian atas.');
    expect(ringkasTemplate('tidak', false)).toBe('Video narasi saja, tanpa logo dan tanpa video penutup.');
    expect(ringkasTemplate('sepanjang', false)).toMatch(/pojok/);
    for (const l of ['tidak', 'sepanjang', 'hingga_footage', 'akhir', 'sepanjang_akhir'] as const) for (const p of [true, false]) expect(ringkasTemplate(l, p)).not.toMatch(/overlay|end card|outro|brand kit/i);
  });
  it('gambar contoh: layar video, panah, layar penutup; logo kecil atau besar sesuai pilihan', () => {
    const html = (logo: Parameters<typeof ContohHasil>[0]['logo'], penutup: boolean) => renderToStaticMarkup(createElement(ContohHasil, { logo, penutup, kode: 'AYS' }));
    const akhir = html('akhir', true);
    expect(akhir).toContain('Layar video');
    expect(akhir).toContain('Layar penutup');
    expect(akhir).toContain('tplLogoBesar');
    expect(akhir).not.toContain('tplLogoKecil');
    expect(html('sepanjang', false)).toContain('tplLogoKecil');
    expect(html('sepanjang', false)).not.toContain('Layar penutup'); // tanpa penutup dan tanpa logo akhir: hanya satu layar
    const both = html('sepanjang_akhir', true);
    expect(both).toContain('tplLogoBesar');
    expect((both.match(/tplLogoKecil/g) ?? []).length).toBe(2);
    expect(html('tidak', true)).not.toContain('tplLogo');
    expect(html('akhir', false)).toContain('2 detik terakhir');
  });
  it('template yang isinya sama dengan pilihan sekarang menjadi kartu aktif; yang diklik menang', () => {
    const a = item({ id: 'a', logo: 'akhir' });
    const b = item({ id: 'b', logo: 'akhir' });
    const c = item({ id: 'c', logo: 'tidak', penutup: null });
    expect(templateCocok([a, b, c], { logo: 'tidak', penutup: null }, null)?.id).toBe('c');
    expect(templateCocok([a, b, c], { logo: 'akhir', penutup: R }, 'b')?.id).toBe('b');
    expect(templateCocok([a, b, c], { logo: 'akhir', penutup: R }, null)?.id).toBe('a');
    expect(templateCocok([a, b, c], { logo: 'sepanjang', penutup: null }, 'a')).toBeNull(); // pilihan sendiri
  });
});

describe('halaman Batch Remix memasang Template sebagai langkah 3 di kartu utama', () => {
  const src = baca('BatchView.tsx');
  it('urutan kartu, kiriman ke mesin, template terakhir diingat, tanpa musik', () => {
    expect(src.indexOf('<BatchTemplate')).toBeGreaterThan(0);
    expect(src.indexOf('<BatchTemplate')).toBeGreaterThan(src.indexOf('aria-label="Susun batch"')); // di dalam kartu utama
    expect(src.indexOf('<BatchTemplate')).toBeLessThan(src.indexOf('aria-label="Kemajuan"'));
    expect(src.replace(/\s+/g, ' ')).toContain('template: { ...(tplAktif');
    expect(src).toContain('api.templateTerakhir(');
    expect(src).toContain("template: ${tplAktif ? tplAktif.nama : 'pilihan sendiri'}"); // ringkasan "Dikirim ke mesin"
    expect(src).not.toMatch(/role\s*[!=]==/); // tanpa tingkatan peran
  });
  it('langkah memuat semua bagian: kartu template, satu kalimat contoh, lipatan logo/penutup/contoh/simpan, catatan jumlah', () => {
    const t = baca('BatchTemplate.tsx');
    for (const k of ['Pilih template (logo dan video penutup)', 'Atur logo &amp; penutup', 'aria-label="Penjelasan contoh hasil"', '+ Simpan jadi template', 'Logo merek', 'Video penutup (diputar di akhir)', 'Tanpa video penutup', 'Contoh hasil', 'Template ini dipakai untuk ${jumlah} varian berikutnya.', 'maxLength={40}', 'Batalkan']) expect(t, k).toContain(k);
    expect(t).toContain('PenutupPicker'); // pustaka penutup yang sama dengan Video iklan
  });
});

describe('klien API template', () => {
  it('memakai rute /api/batch-template per merek', async () => {
    const dipanggil: { url: string; method: string; body: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        dipanggil.push({ url, method: String(init.method), body: String(init.body ?? '') });
        return new Response(JSON.stringify({ daftar: [], terakhir: null, revision: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    const api = createApi('tok');
    await api.templateDaftar('b-1');
    await api.templateSimpan('b-1', { nama: 'Promo', logo: 'akhir', penutup: R });
    await api.templateTerakhir('b-1', 'bawaan-polos');
    await api.templateHapus('b-1', 't-promo');
    expect(dipanggil.map((d) => `${d.method} ${d.url}`)).toEqual(['GET /api/batch-template/b-1', 'POST /api/batch-template/b-1', 'POST /api/batch-template/b-1/terakhir', 'DELETE /api/batch-template/b-1/t-promo']);
    expect(JSON.parse(dipanggil[1]!.body)).toEqual({ nama: 'Promo', logo: 'akhir', penutup: R });
    expect(JSON.parse(dipanggil[2]!.body)).toEqual({ id: 'bawaan-polos' });
  });
});

describe('demo browser', () => {
  it('tiga template bawaan, simpan, terakhir, hapus', async () => {
    const api = createDemoApi();
    const { brands } = await api.brands();
    const id = brands[0]!.brand_id;
    const d = await api.templateDaftar(id);
    expect(d.daftar.map((x) => x.nama)).toEqual(['Logo di akhir', 'Logo sepanjang video', 'Polos']);
    const s = await api.templateSimpan(id, { nama: 'Promo', logo: 'sepanjang', penutup: null });
    expect(s.daftar).toHaveLength(4);
    await expect(api.templateSimpan(id, { nama: 'polos', logo: 'tidak', penutup: null })).rejects.toBeTruthy();
    expect((await api.templateTerakhir(id, s.id)).terakhir).toBe(s.id);
    expect((await api.templateHapus(id, s.id)).daftar).toHaveLength(3);
  });
});

describe('lipatan "Atur logo & penutup"', () => {
  const t = baca('BatchTemplate.tsx');
  it('tertutup bawaan dan terbuka sendiri saat "+ Simpan jadi template" diklik', () => {
    expect(t).toContain("const [aturBuka, setAturBuka] = useState(false)");
    expect(t).toMatch(/<details className="lipatan" open=\{aturBuka\}/);
    expect(t).toMatch(/setSimpanBuka\(\(b\) => !b\);\s*setAturBuka\(true\);/);
  });
  it('logo, penutup, contoh gambar, dan form simpan ada di dalam lipatan; kartu dan kalimat contoh di luarnya', () => {
    const dalam = t.slice(t.indexOf('<details className="lipatan"'), t.indexOf('</details>'));
    for (const k of ['Logo merek', 'Video penutup (diputar di akhir)', 'Contoh hasil', 'aria-label="Nama template"']) expect(dalam, k).toContain(k);
    const luar = t.slice(0, t.indexOf('<details className="lipatan"'));
    for (const k of ['aria-label="Pilih template"', 'aria-label="Penjelasan contoh hasil"', 'aria-label="Catatan template"']) expect(luar, k).toContain(k);
  });
});
