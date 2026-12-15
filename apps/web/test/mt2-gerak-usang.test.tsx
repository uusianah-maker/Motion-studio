import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LangkahGerak } from '../src/views/mt2/LangkahGerak';
import type { Mt2Ctx } from '../src/views/mt2/konteks';

function ctxDengan(versiGambar: number, adeganVersi: number | undefined): Mt2Ctx {
  const proyek = {
    variasi: [{ variasi_id: 'v1', karakter_id: 'k1', atasan_id: null, bawahan_id: null, lain_id: null, lokasi_id: 'l1', aktif: true, asal: 'mesin' }],
    adegan: [{ variasi_id: 'v1', adegan_id: '1', kunci: 'a1', gambar: { status: 'siap', versi: versiGambar }, keputusan: 'setuju', prompt: 'p' }],
    potongan: [{ variasi_id: 'v1', adegan_id: '1', kunci: 'a1', status: 'siap', sumber: 'mesin', model: 'omni', versi: 1, durasi: 1, alasan: null, qc: null, keputusan: 'setuju', diubah_at: 1, adegan_versi: adeganVersi }],
    tugas: [],
  };
  return { mt2: {}, readOnly: true, busy: false, jalankan: async () => undefined, projectId: 'p1', proyek, pindah: () => undefined, setProyek: () => undefined } as unknown as Mt2Ctx;
}

describe('langkah 6: potongan dari gambar adegan yang sudah dibuat ulang', () => {
  it('gambar diganti sesudah potongan jadi: ada peringatan', () => {
    const html = renderToStaticMarkup(<LangkahGerak ctx={ctxDengan(2, 1)} />);
    expect(html).toContain('masih menggerakkan gambar lama');
  });
  it('gambar sama, atau potongan lama tanpa catatan versi: tidak ada peringatan', () => {
    expect(renderToStaticMarkup(<LangkahGerak ctx={ctxDengan(1, 1)} />)).not.toContain('masih menggerakkan gambar lama');
    expect(renderToStaticMarkup(<LangkahGerak ctx={ctxDengan(3, undefined)} />)).not.toContain('masih menggerakkan gambar lama');
  });
});

describe('langkah 6: catatan tiap potongan', () => {
  it('semua catatan tampil dengan nama variasi dan potongannya', () => {
    const c = ctxDengan(1, 1);
    const p = (c.proyek as unknown as { potongan: Record<string, unknown>[] }).potongan;
    p[0] = { ...p[0], alasan: 'Buat ulang dibatalkan, potongan lama masih dipakai.' };
    p.push({ ...p[0], kunci: 'a2', adegan_id: '2', status: 'gagal', alasan: 'Terhenti karena server mulai ulang.' });
    const html = renderToStaticMarkup(<LangkahGerak ctx={c} />);
    expect(html).toContain('data-catatan-potongan="v1/a1"');
    expect(html).toContain('data-catatan-potongan="v1/a2"');
    expect(html).toContain('Terhenti karena server mulai ulang.');
  });
});
