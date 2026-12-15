import { describe, expect, it } from 'vitest';
import { hasilUsang } from '../src/views/mt2/helpers';
import type { Mt2Potongan } from '../src/mt2Api';

const pot = (kunci: string, versi: number, keputusan: Mt2Potongan['keputusan'] = 'setuju'): Mt2Potongan => ({ variasi_id: 'v1', adegan_id: kunci.slice(1), kunci, status: 'siap', sumber: 'mesin', model: null, versi, durasi: 1, alasan: null, qc: null, keputusan, diubah_at: 1 });

describe('hasilUsang', () => {
  const h = { status: 'siap' as const, klip_versi: { a1: 1, a2: 1 } };
  it('sama dengan potongan yang disetujui sekarang: tidak usang', () => {
    expect(hasilUsang(h, [pot('a1', 1), pot('a2', 1)], 'v1')).toBe(false);
  });
  it('potongan diganti atau diulang sesudah digabung: usang', () => {
    expect(hasilUsang(h, [pot('a1', 1), pot('a2', 2)], 'v1')).toBe(true);
  });
  it('potongan baru yang belum disetujui tetap membuatnya usang (video lama berisi potongan yang ditolak)', () => {
    expect(hasilUsang(h, [pot('a1', 1), pot('a2', 2, 'belum')], 'v1')).toBe(true);
  });
  it('potongan yang sama tetapi kini ditolak (Ulang): usang', () => {
    expect(hasilUsang(h, [pot('a1', 1), pot('a2', 1, 'ulang')], 'v1')).toBe(true);
  });
  it('potongan sedang dibuat ulang: usang', () => {
    expect(hasilUsang(h, [pot('a1', 1), { ...pot('a2', 1), status: 'membuat' }], 'v1')).toBe(true);
  });
  it('potongan dibuat dari gambar adegan yang sudah diganti: usang bila adegan diberikan', () => {
    const adegan = [{ variasi_id: 'v1', kunci: 'a2', gambar: { versi: 2 } }] as never;
    const p = [pot('a1', 1), { ...pot('a2', 1), adegan_versi: 1 }];
    expect(hasilUsang(h, p, 'v1', adegan)).toBe(true);
    expect(hasilUsang(h, p, 'v1')).toBe(false);
  });
  it('variasi lain tidak ikut menentukan', () => {
    expect(hasilUsang(h, [pot('a1', 1), { ...pot('a2', 9), variasi_id: 'v2' }], 'v1')).toBe(false);
  });
  it('hasil lama tanpa catatan versi atau yang belum siap tidak ditandai', () => {
    expect(hasilUsang({ status: 'siap', klip_versi: undefined }, [pot('a1', 5)], 'v1')).toBe(false);
    expect(hasilUsang({ status: 'menggabung', klip_versi: { a1: 1 } }, [pot('a1', 5)], 'v1')).toBe(false);
    expect(hasilUsang(undefined, [], 'v1')).toBe(false);
  });
});
