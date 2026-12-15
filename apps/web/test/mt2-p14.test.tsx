import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LangkahAdegan } from '../src/views/mt2/LangkahAdegan';
import { LangkahGabung } from '../src/views/mt2/LangkahGabung';
import { LangkahGerak } from '../src/views/mt2/LangkahGerak';
import { LangkahProduk } from '../src/views/mt2/LangkahProduk';
import { LangkahQc } from '../src/views/mt2/LangkahQc';
import type { Mt2Ctx } from '../src/views/mt2/konteks';

const SIAP = { status: 'siap', versi: 1, sumber: 'manual', mesin: null, alasan: null };
const produk = (id: string, jenis: string) => ({ produk_id: id, nama: id, jenis, jenis_sumber: 'manual', yakin: 1, asal: 'upload', katalog: null, warna_utama: null, gambar: SIAP, created_at: 1 });
const variasi = (id: string, atasan: string | null, bawahan: string | null) => ({ variasi_id: id, karakter_id: 'k1', atasan_id: atasan, bawahan_id: bawahan, lain_id: null, lokasi_id: 'l1', aktif: true, asal: 'mesin' });
const adegan = (v: string, kunci: string, keputusan = 'setuju') => ({ variasi_id: v, adegan_id: kunci.slice(1), kunci, gambar: { status: 'siap', versi: 1 }, keputusan, prompt: 'p' });
const klip = (v: string, kunci: string, o: Record<string, unknown> = {}) => ({ variasi_id: v, adegan_id: kunci.slice(1), kunci, status: 'siap', sumber: 'mesin', model: 'omni', versi: 1, durasi: 1, alasan: null, qc: null, keputusan: 'setuju', diubah_at: 1, ...o });
const tag = (html: string, label: string) => new RegExp(`<(?:button|select)[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0] ?? '';

function ctx(proyek: Record<string, unknown>, o: { readOnly?: boolean } = {}): Mt2Ctx {
  const dasar = { inti: { durasi_target: null, durasi_contoh: null, lokasi_ids: ['l1'], karakter_id: 'k1', revision: 1 }, musik: { pilihan: 'tanpa', status: 'siap', durasi: null, ref: null, alasan: null }, produk: [], variasi: [], adegan: [], potongan: [], hasil: [], tugas: [] };
  return { api: {}, mt2: {}, brandId: 'b1', readOnly: o.readOnly ?? false, busy: false, jalankan: async () => undefined, projectId: 'p1', proyek: { ...dasar, ...proyek }, pustaka: { revision: 1, lokasi: [] }, karakter: [], frames: {}, transfer: null, catat: () => undefined, pindah: () => undefined, setProyek: () => undefined } as unknown as Mt2Ctx;
}

// V1 dan V2 sudah jadi dan disetujui; V3 baru ditambah: gambarnya jadi tapi belum disetujui dan belum punya potongan.
const proyekV3 = {
  variasi: [variasi('v1', null, null), variasi('v2', null, null), variasi('v3', null, null)],
  adegan: [adegan('v1', 'a1'), adegan('v2', 'a1'), adegan('v3', 'a1', 'belum'), adegan('v3', 'a2', 'belum')],
  potongan: [klip('v1', 'a1'), klip('v2', 'a1')],
};

describe('langkah 6: variasi baru yang gambarnya belum disetujui', () => {
  it('V3 tampil dengan alasannya dan petunjuk ke langkah 5', () => {
    const html = renderToStaticMarkup(<LangkahGerak ctx={ctx(proyekV3)} />);
    expect(html).toContain('data-menunggu-gambar');
    expect(html).toContain('V3');
    expect(html).toContain('belum disetujui, jadi belum bisa digerakkan');
    expect(html).toContain('V3 · belum digerakkan, gambar adegannya belum disetujui (langkah 5)');
  });
  it('semua gambar sudah disetujui: tidak ada catatan menunggu', () => {
    const html = renderToStaticMarkup(<LangkahGerak ctx={ctx({ ...proyekV3, adegan: proyekV3.adegan.map((a) => ({ ...a, keputusan: 'setuju' })) })} />);
    expect(html).not.toContain('data-menunggu-gambar');
  });
});

describe('langkah 7: ulang berbayar bisa dibatalkan di tempat', () => {
  const ulang = { ...proyekV3, tugas: [{ tugas_id: 't1', jenis: 'gerak', state: 'jalan', sasaran: 'v1/a1', label: 'V1 adegan 1' }] };
  it('ada tombol Batalkan selama potongan dibuat ulang', () => {
    const html = renderToStaticMarkup(<LangkahQc ctx={ctx(ulang)} />);
    expect(html).toContain('Membuat ulang potongan');
    expect(html).toContain('aria-label="Batalkan semua yang sedang berjalan"');
  });
  it('hanya baca: tidak ada tombol', () => {
    expect(renderToStaticMarkup(<LangkahQc ctx={ctx(ulang, { readOnly: true })} />)).not.toContain('Batalkan semua yang sedang berjalan');
  });
  it('tidak ada tugas gerak: tidak ada kotak', () => {
    expect(renderToStaticMarkup(<LangkahQc ctx={ctx(proyekV3)} />)).not.toContain('Membuat ulang potongan');
  });
});

describe('langkah 7: kotak membuat ulang hanya untuk potongan yang diulang', () => {
  const t = (id: string, state: string, sasaran: string, dibuat_at = 10) => ({ tugas_id: id, jenis: 'gerak', state, sasaran, label: sasaran, dibuat_at, alasan: null });
  it('pembuatan pertama di langkah 6 (potongan belum pernah jadi) tidak ikut dihitung', () => {
    const p = { ...proyekV3, potongan: [klip('v1', 'a1', { versi: 0, status: 'antre' })], tugas: [t('t1', 'jalan', 'v1/a1')] };
    expect(renderToStaticMarkup(<LangkahQc ctx={ctx(p)} />)).not.toContain('Membuat ulang potongan');
  });
  it('semua tugas sudah selesai atau dibatalkan: kotak hilang', () => {
    const p = { ...proyekV3, tugas: [t('t1', 'siap', 'v1/a1'), t('t2', 'batal', 'v2/a1')] };
    expect(renderToStaticMarkup(<LangkahQc ctx={ctx(p)} />)).not.toContain('Membuat ulang potongan');
  });
  it('ada yang diulang: hanya tugas sejak ulang itu yang dihitung', () => {
    const p = { ...proyekV3, tugas: [t('t0', 'siap', 'v1/a1', 1), t('t1', 'jalan', 'v1/a1', 10), t('t2', 'siap', 'v2/a1', 11)] };
    expect(renderToStaticMarkup(<LangkahQc ctx={ctx(p)} />)).toContain('1 dari 2 selesai');
  });
});

describe('langkah 8: arah yang benar untuk variasi yang belum bisa digabung', () => {
  it('gambar belum disetujui: menyuruh ke langkah 5, bukan langkah 7', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctx(proyekV3)} />);
    expect(html).toContain('di antaranya karena gambar adegannya belum semua disetujui (langkah 5, lalu digerakkan di langkah 6)');
    expect(html).not.toContain('potongannya belum semua disetujui (langkah 7)');
  });
  it('potongan belum disetujui: tetap menyuruh ke langkah 7', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctx({ variasi: [variasi('v1', null, null)], adegan: [adegan('v1', 'a1')], potongan: [klip('v1', 'a1', { keputusan: 'belum' })] })} />);
    expect(html).toContain('di antaranya karena potongannya belum semua disetujui (langkah 7)');
  });
  it('potongan belum dibuat: menyuruh ke langkah 6', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctx({ variasi: [variasi('v1', null, null)], adegan: [adegan('v1', 'a1')], potongan: [] })} />);
    expect(html).toContain('di antaranya karena potongannya belum digerakkan atau perlu digerakkan ulang (langkah 6)');
  });
});

describe('langkah 4: produk yang variasinya sudah punya hasil jadi', () => {
  const dasar = {
    produk: [produk('a1', 'atasan'), produk('a2', 'atasan'), produk('b1', 'bawahan'), produk('t1', 'terusan')],
    variasi: [variasi('v1', 'a1', 'b1'), variasi('v2', 'a2', null)],
  };
  it('gambar adegan sudah jadi: Buang mati, jenis tidak bisa diganti ke yang merusak hasilnya', () => {
    const html = renderToStaticMarkup(<LangkahProduk ctx={ctx({ ...dasar, adegan: [adegan('v1', 'a1')] })} />);
    expect(tag(html, 'Buang a1')).toContain('disabled');
    expect(tag(html, 'Buang b1')).toContain('disabled');
    expect(tag(html, 'Buang a2')).not.toContain('disabled');
    expect(tag(html, 'Jenis a1')).toContain('disabled'); // semua pilihan lain merusak baris atasan
    expect(tag(html, 'Jenis a2')).not.toContain('disabled');
    expect(tag(html, 'Jenis t1')).not.toContain('disabled'); // t1 tidak dipakai variasi
  });
  it('potongan atau video gabungan yang jadi juga dihitung; yang belum jadi tidak', () => {
    expect(tag(renderToStaticMarkup(<LangkahProduk ctx={ctx({ ...dasar, potongan: [klip('v2', 'a1')] })} />), 'Buang a2')).toContain('disabled');
    expect(tag(renderToStaticMarkup(<LangkahProduk ctx={ctx({ ...dasar, hasil: [{ variasi_id: 'v2', status: 'siap' }] })} />), 'Buang a2')).toContain('disabled');
    expect(tag(renderToStaticMarkup(<LangkahProduk ctx={ctx({ ...dasar, adegan: [{ ...adegan('v2', 'a1'), gambar: { status: 'gagal', versi: 1 } }] })} />), 'Buang a2')).not.toContain('disabled');
  });
  it('produk "lain" boleh pindah antara terusan dan lain-lain, tidak ke atasan', () => {
    const p = { produk: [produk('x1', 'lain')], variasi: [{ ...variasi('v1', null, null), lain_id: 'x1' }], adegan: [adegan('v1', 'a1')] };
    const html = renderToStaticMarkup(<LangkahProduk ctx={ctx(p)} />);
    expect(tag(html, 'Jenis x1')).not.toContain('disabled');
    expect(tag(html, 'Buang x1')).toContain('disabled');
    expect(html).toMatch(/<option value="atasan" disabled=""/);
    expect(html).not.toMatch(/<option value="terusan" disabled=""/);
  });
});

describe('langkah 5: Ganti dan alasan buat ulang gagal', () => {
  const tagGanti = (html: string, n: number) => new RegExp(`<[^>]*aria-label="Ganti gambar adegan ${n} dengan file sendiri"[^>]*>`).exec(html)?.[0] ?? '';
  const ag = (kunci: string, status: string, alasan: string | null = null) => ({ ...adegan('v1', kunci), gambar: { status, versi: 1, sumber: 'mesin', mesin: null, alasan } });
  const proyek5 = (adg: unknown[]) => ({ variasi: [variasi('v1', null, null)], adegan: adg });
  it('tombol Ganti mati selagi gambar antre atau dibuat, hidup saat siap', () => {
    const html = renderToStaticMarkup(<LangkahAdegan ctx={ctx(proyek5([ag('a1', 'antre'), ag('a2', 'membuat'), ag('a3', 'siap')]))} />);
    expect(tagGanti(html, 1)).toContain('disabled');
    expect(tagGanti(html, 2)).toContain('disabled');
    expect(tagGanti(html, 3)).not.toContain('disabled');
  });
  it('gambar lama masih dipakai: alasan buat ulang gagal tampil di kartu', () => {
    const html = renderToStaticMarkup(<LangkahAdegan ctx={ctx(proyek5([ag('a1', 'siap', 'Buat ulang gagal, gambar lama masih dipakai. Kunci ditolak.')]))} />);
    expect(html).toContain('gambar lama masih dipakai');
  });
});
