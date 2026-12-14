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
  it('potongan baru yang belum disetujui tidak membuatnya usang', () => {
    expect(hasilUsang(h, [pot('a1', 1), pot('a2', 2, 'belum')], 'v1')).toBe(false);
  });
  it('hasil lama tanpa catatan versi atau yang belum siap tidak ditandai', () => {
    expect(hasilUsang({ status: 'siap', klip_versi: undefined }, [pot('a1', 5)], 'v1')).toBe(false);
    expect(hasilUsang({ status: 'menggabung', klip_versi: { a1: 1 } }, [pot('a1', 5)], 'v1')).toBe(false);
    expect(hasilUsang(undefined, [], 'v1')).toBe(false);
  });
});
