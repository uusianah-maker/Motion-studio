import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LangkahProduk } from '../src/views/mt2/LangkahProduk';
import type { Mt2Ctx } from '../src/views/mt2/konteks';

const SIAP = { status: 'siap', versi: 1, sumber: 'manual', mesin: null, alasan: null };
const produk = (id: string, jenis: string) => ({ produk_id: id, nama: id, jenis, jenis_sumber: 'manual', yakin: 1, asal: 'upload', katalog: null, warna_utama: null, gambar: SIAP, created_at: 1 });

function ctxDengan(tugas: unknown[]): Mt2Ctx {
  const proyek = {
    inti: { durasi_target: null, durasi_contoh: null, lokasi_ids: ['l1'], karakter_id: 'k1', revision: 1 },
    musik: { pilihan: 'tanpa', status: 'siap', durasi: null, ref: null, alasan: null },
    produk: [produk('a1', 'atasan'), produk('a2', 'atasan'), produk('b1', 'bawahan')],
    variasi: [
      { variasi_id: 'v1', karakter_id: 'k1', atasan_id: 'a1', bawahan_id: 'b1', lain_id: null, lokasi_id: 'l1', aktif: true, asal: 'mesin' },
      { variasi_id: 'v2', karakter_id: 'k1', atasan_id: 'a2', bawahan_id: 'b1', lain_id: null, lokasi_id: 'l1', aktif: true, asal: 'mesin' },
    ],
    adegan: [],
    potongan: [],
    hasil: [],
    tugas,
  };
  return { api: {}, mt2: {}, brandId: 'b1', readOnly: false, busy: false, jalankan: async () => undefined, projectId: 'p1', proyek, pustaka: { revision: 1, lokasi: [] }, karakter: [], pindah: () => undefined, setProyek: () => undefined } as unknown as Mt2Ctx;
}
const tugas = (sasaran: string, state: string) => ({ tugas_id: 't', jenis: 'adegan', state, sasaran });
const tag = (html: string, label: string) => new RegExp(`<(?:button|select)[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0] ?? '';

describe('langkah 4: produk yang variasinya sedang dibuat', () => {
  it('gambar variasi sedang dibuat: tombol Buang dan pilihan jenis produk itu mati, produk lain tetap bisa', () => {
    const html = renderToStaticMarkup(<LangkahProduk ctx={ctxDengan([tugas('v1/a1', 'jalan')])} />);
    expect(tag(html, 'Buang a1')).toContain('disabled');
    expect(tag(html, 'Jenis a1')).toContain('disabled');
    expect(tag(html, 'Buang b1')).toContain('disabled'); // bawahan yang sama dipakai v1
    expect(tag(html, 'Buang a2')).not.toContain('disabled');
    expect(tag(html, 'Jenis a2')).not.toContain('disabled');
  });
  it('tugas antre juga dihitung; tugas yang sudah selesai tidak', () => {
    expect(tag(renderToStaticMarkup(<LangkahProduk ctx={ctxDengan([tugas('v2', 'antre')])} />), 'Buang a2')).toContain('disabled');
    const html = renderToStaticMarkup(<LangkahProduk ctx={ctxDengan([tugas('v1/a1', 'siap'), tugas('v2/a1', 'gagal')])} />);
    expect(tag(html, 'Buang a1')).not.toContain('disabled');
    expect(tag(html, 'Buang a2')).not.toContain('disabled');
  });
});
