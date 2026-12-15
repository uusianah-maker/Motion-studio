import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMt2Api } from '../src/mt2Api';
import { GambarBlob, LihatAsli } from '../src/views/mt2/pieces';

describe('MT2 gambar: pratinjau kecil di layar, ukuran asli kalau diminta', () => {
  it('tampilan minta ?kecil=1; "lihat ukuran asli" minta file aslinya', async () => {
    const jalur: string[] = [];
    const mt2 = createMt2Api({ call: async () => ({}) as never, blob: async (p) => (jalur.push(p), new Blob()) });
    await mt2.karakterGambar('b1', 'k1', 'muka', 'depan');
    await mt2.karakterGambar('b1', 'k1', 'muka', 'depan', 'asli');
    await mt2.produkGambar('p1', 'pr1');
    await mt2.produkGambar('p1', 'pr1', 'asli');
    await mt2.lokasiGambar('b1', 'l1', 'asli');
    await mt2.adeganGambar('p1', 'v1', 'a1', 'asli');
    expect(jalur).toEqual([
      '/api/mt2/brand/b1/karakter/k1/gambar/muka/depan?kecil=1',
      '/api/mt2/brand/b1/karakter/k1/gambar/muka/depan',
      '/api/mt2/proyek/p1/produk/pr1/gambar?kecil=1',
      '/api/mt2/proyek/p1/produk/pr1/gambar',
      '/api/mt2/brand/b1/lokasi/l1/gambar',
      '/api/mt2/proyek/p1/adegan/v1/a1/gambar',
    ]);
  });

  it('gambar yang masih dimuat bilang "memuat…", bukan "dibuat…"', () => {
    const html = renderToStaticMarkup(<GambarBlob muat={async () => new Blob()} versi={1} aktif alt="Muka Depan" kosong="dibuat…" />);
    expect(html).toContain('memuat…');
    expect(html).not.toContain('dibuat…');
    expect(renderToStaticMarkup(<GambarBlob muat={async () => new Blob()} versi={1} aktif={false} alt="x" kosong="belum dibuat" />)).toContain('belum dibuat');
  });

  it('jendela ukuran asli: judul, pesan memuat, tombol Tutup', () => {
    const html = renderToStaticMarkup(<LihatAsli muat={async () => new Blob()} versi={1} alt="Muka Depan" onClose={() => undefined} />);
    expect(html).toContain('Muka Depan · ukuran asli');
    expect(html).toContain('memuat ukuran asli');
    expect(html).toContain('Tutup');
  });
});
