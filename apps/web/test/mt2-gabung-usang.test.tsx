import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LangkahGabung } from '../src/views/mt2/LangkahGabung';
import type { Mt2Ctx } from '../src/views/mt2/konteks';

function ctxDengan(klipVersi: Record<string, number> | undefined, versiPotongan: number, o: { keputusan?: string; adegan_versi?: number; gambarVersi?: number } = {}): Mt2Ctx {
  const proyek = {
    variasi: [{ variasi_id: 'v1', karakter_id: 'k1', atasan_id: null, bawahan_id: null, lain_id: null, lokasi_id: 'l1', aktif: true, asal: 'mesin' }],
    produk: [],
    adegan: [{ variasi_id: 'v1', adegan_id: '1', kunci: 'a1', gambar: { versi: o.gambarVersi ?? 1 }, keputusan: 'setuju' }],
    tugas: [],
    musik: { pilihan: 'tanpa' },
    potongan: [{ variasi_id: 'v1', adegan_id: '1', kunci: 'a1', status: 'siap', sumber: 'manual', model: null, versi: versiPotongan, durasi: 1, alasan: null, qc: null, keputusan: o.keputusan ?? 'setuju', diubah_at: 1, adegan_versi: o.adegan_versi }],
    hasil: [{ variasi_id: 'v1', status: 'siap', durasi: 4, skor_rata: 90, ref: { media_id: 'm', version_id: 'v' }, nama_file: 'x.mp4', alasan: null, dibuat_at: 5, klip_versi: klipVersi }],
  };
  return { mt2: {}, readOnly: false, busy: false, jalankan: async () => undefined, projectId: 'p1', proyek, karakter: [], pustaka: null, catat: () => undefined, pindah: () => undefined, setProyek: () => undefined } as unknown as Mt2Ctx;
}

describe('langkah 8: hasil yang berisi potongan lama', () => {
  it('potongan diganti sesudah digabung: ada tombol gabung ulang dan peringatan', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctxDengan({ a1: 1 }, 2)} />);
    expect(html).toContain('Gabung ulang V1');
    expect(html).toContain('masih berisi potongan lama');
    expect(html).toContain('(1 siap digabung)');
  });
  it('potongan sama: tidak ada tombol gabung ulang', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctxDengan({ a1: 2 }, 2)} />);
    expect(html).not.toContain('Gabung ulang V1');
    // Semuanya sudah jadi: tombol tidak lagi bilang "0 siap digabung" (menyesatkan), tapi menjelaskan bahwa semua sudah digabung.
    expect(html).not.toContain('0 siap digabung');
    expect(html).toContain('Semua variasi sudah digabung (1 video siap diunduh)');
  });
  it('produk variasi sudah dibuang: nama tidak menampilkan kode mentah', () => {
    const c = ctxDengan({ a1: 2 }, 2);
    (c.proyek.variasi[0] as unknown as Record<string, unknown>).atasan_id = 'pr-mxnyon0v-ffd2';
    const html = renderToStaticMarkup(<LangkahGabung ctx={c} />);
    expect(html).not.toContain('pr-mxnyon0v-ffd2');
    expect(html).toContain('produk sudah dibuang');
  });
  it('potongan ditolak/belum disetujui sesudah digabung: video dianggap usang dengan penjelasan', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctxDengan({ a1: 1 }, 2, { keputusan: 'belum' })} />);
    expect(html).toContain('diganti, diulang, atau ditolak');
    expect(html).toContain('perlu digabung ulang');
    // Server refuses the whole variation while one scene is unapproved: the button must not invite that, and the text must say so.
    expect(html).not.toContain('Server hanya menyambung');
    expect(html).toContain('1 potongan belum disetujui di langkah 7');
    expect(html).toContain('baru bisa digabung kalau semua potongannya sudah disetujui');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Gabung semua variasi \(0 siap digabung\)/);
  });
  it('potongan dari gambar adegan yang sudah diganti: peringatan di halaman 8', () => {
    const html = renderToStaticMarkup(<LangkahGabung ctx={ctxDengan({ a1: 1 }, 1, { adegan_versi: 1, gambarVersi: 2 })} />);
    expect(html).toContain('gambar adegan yang sudah diganti');
    expect(html).toContain('Gerakkan ulang di langkah 6');
  });
});
