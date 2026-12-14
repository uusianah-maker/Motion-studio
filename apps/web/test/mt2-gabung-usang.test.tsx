import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LangkahGabung } from '../src/views/mt2/LangkahGabung';
import type { Mt2Ctx } from '../src/views/mt2/konteks';

function ctxDengan(klipVersi: Record<string, number> | undefined, versiPotongan: number): Mt2Ctx {
  const proyek = {
    variasi: [{ variasi_id: 'v1', karakter_id: 'k1', atasan_id: null, bawahan_id: null, lain_id: null, lokasi_id: 'l1', aktif: true, asal: 'mesin' }],
    produk: [],
    tugas: [],
    musik: { pilihan: 'tanpa' },
    potongan: [{ variasi_id: 'v1', adegan_id: '1', kunci: 'a1', status: 'siap', sumber: 'manual', model: null, versi: versiPotongan, durasi: 1, alasan: null, qc: null, keputusan: 'setuju', diubah_at: 1 }],
    hasil: [{ variasi_id: 'v1', status: 'siap', durasi: 4, skor_rata: 90, ref: { media_id: 'm', version_id: 'v' }, nama_file: 'x.mp4', alasan: null, dibuat_at: 5, klip_versi: klipVersi }],
  };
  return { mt2: {}, readOnly: false, busy: false, jalankan: async () => undefined, projectId: 'p1', proyek, karakter: [], pustaka: null, catat: () => undefined, pindah: () => undefined, setProyek: () => undefined } as unknown as Mt2Ctx;
}

describe('langkah 8: hasil yang berisi potongan lama', () => {
  it('potongan diganti sesudah digabung: ada tombol gabung ulang dan peringatan', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctxDengan({ a1: 1 }, 2)} />);
    expect(html).toContain('Gabung ulang V1');
    expect(html).toContain('masih berisi potongan lama');
    expect(html).toContain('(1 belum)');
  });
  it('potongan sama: tidak ada tombol gabung ulang', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctxDengan({ a1: 2 }, 2)} />);
    expect(html).not.toContain('Gabung ulang V1');
    expect(html).toContain('(0 belum)');
  });
});
