import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from '../errors.js';
import { MT2_PERKIRAAN_BERLAKU_MS, type Mt2Biaya, type Mt2JenisBiaya, type Mt2Konfirmasi, type Mt2MesinAi, type Mt2Perkiraan } from './kontrak.js';

/**
 * Motion Transfer v2 cost confirmation (owner team: kunci-karakter-lokasi). PRD §5: before making face
 * angles, bodies, the location library, scene pictures or clips the team sees "jumlah + perkiraan
 * biaya" and presses Setuju. The server enforces it: `terbit` gives a one-time token bound to the
 * exact selection (`lingkup`, hashed); `pakai` refuses (428 NOT_APPROVED) a missing / expired / used
 * token or a selection that changed since the estimate. Tokens live in memory (restart = ask again).
 */
const stabil = (x: unknown): string => {
  if (Array.isArray(x)) return `[${x.map(stabil).join(',')}]`;
  if (x && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stabil(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(x ?? null);
};
export const sidikLingkup = (lingkup: unknown): string => createHash('sha256').update(stabil(lingkup)).digest('hex');

export function createMt2Konfirmasi(opts: { mesin: Mt2MesinAi; biaya: Mt2Biaya; now?: () => number }): Mt2Konfirmasi {
  const now = opts.now ?? Date.now;
  const tokens = new Map<string, { p: Mt2Perkiraan; sidik: string; dipakai: boolean }>();
  const bersihkan = () => {
    for (const [k, v] of tokens) if (v.p.berlaku_sampai < now() - 60_000) tokens.delete(k);
  };

  return {
    async terbit(input) {
      bersihkan();
      const harga = await opts.mesin.harga();
      const satuan = harga_satuan(input.jenis, input.mesin, harga);
      const biaya = satuan === null ? null : satuan * input.jumlah;
      const hari = await opts.biaya.hariIni();
      const p: Mt2Perkiraan = {
        token: randomBytes(18).toString('base64url'),
        jenis: input.jenis,
        jumlah: input.jumlah,
        satuan: input.jenis === 'gerak' ? 'potongan' : 'gambar',
        rincian: input.rincian,
        mesin: input.mesin,
        biaya,
        mata_uang: 'IDR',
        hari_ini: hari,
        dalam_batas: hari.batas === null || (biaya ?? 0) + hari.terpakai <= hari.batas,
        catatan: input.catatan ?? (satuan === null ? 'Harga per item belum diisi di menu AI, jadi biaya belum bisa dihitung.' : null),
        berlaku_sampai: now() + MT2_PERKIRAAN_BERLAKU_MS,
      };
      tokens.set(p.token, { p, sidik: sidikLingkup(input.lingkup), dipakai: false });
      return p;
    },
    async pakai(token, jenis: Mt2JenisBiaya, lingkup) {
      bersihkan();
      const t = typeof token === 'string' ? tokens.get(token) : undefined;
      if (!t) throw new ApiError(428, 'NOT_APPROVED', 'Belum disetujui: lihat perkiraan biaya dulu lalu tekan Setuju');
      if (t.dipakai) throw new ApiError(428, 'NOT_APPROVED', 'Persetujuan ini sudah dipakai. Minta perkiraan baru.');
      if (t.p.berlaku_sampai < now()) throw new ApiError(428, 'NOT_APPROVED', 'Persetujuan sudah kedaluwarsa (lebih dari 15 menit). Minta perkiraan baru.');
      if (t.p.jenis !== jenis || t.sidik !== sidikLingkup(lingkup)) throw new ApiError(428, 'NOT_APPROVED', 'Pilihan berubah sejak perkiraan dibuat. Minta perkiraan baru.');
      // Live check (not the one from `terbit`): the owner may have raised the cap, or spent more, since.
      const hari = await opts.biaya.hariIni();
      if (hari.batas !== null && hari.terpakai + (t.p.biaya ?? 0) > hari.batas) throw new ApiError(402, 'BUDGET_EXCEEDED', 'Perkiraan biaya melewati batas harian. Kurangi jumlah atau naikkan batas di menu AI.');
      t.dipakai = true;
      return t.p;
    },
  };
}

function harga_satuan(jenis: Mt2JenisBiaya, mesin: Mt2Perkiraan['mesin'], h: Awaited<ReturnType<Mt2MesinAi['harga']>>): number | null {
  if (jenis === 'gerak' || mesin === 'omni') return h.per_potongan;
  return h.per_gambar[mesin] ?? null;
}
