import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Mt2ProyekView } from '../src/mt2/kontrak.js';
import { Mt2MesinError } from '../src/mt2/kontrak.js';
import { bacaQc } from '../src/mt2/simpan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, buatMp4, semai, tunggu } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;
const item = { variasi_id: 'v1', kunci: 'a1' };

/** First call makes a clip at once; later calls follow `mode` (held until cancelled, or failing). */
async function siap() {
  const mp4 = await buatMp4(path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-p8-')), 'x.mp4'), 1.2);
  const st = { mode: 'ok' as 'ok' | 'tahan' | 'gagal', panggilan: 0 };
  const mesin = mesinPalsu({
    gerakkan: async (i) => {
      st.panggilan++;
      if (st.mode === 'gagal') throw new Mt2MesinError('Mesin gerak menolak', 'lain');
      if (st.mode === 'tahan') {
        await new Promise<void>((res, rej) => {
          if (i.signal?.aborted) rej(new Mt2MesinError('Dibatalkan', 'batal'));
          i.signal?.addEventListener('abort', () => rej(new Mt2MesinError('Dibatalkan', 'batal')));
          void res;
        });
      }
      return { bytes: mp4, model: 'omni-1.2' };
    },
  });
  const t = await siapkanMt2({ mesin });
  await semai(t, { variasi: 1, adegan: 2 });
  const buat = async () => {
    const { perkiraan } = await t.panggil<{ perkiraan: { token: string } }>('POST', `${U}/gerak/perkiraan`, { item: [item] });
    return t.panggil<{ proyek: Mt2ProyekView }>('POST', `${U}/gerak/buat`, { item: [item], token: perkiraan.token });
  };
  const lihat = async () => {
    const r = await t.panggil<{ proyek: Mt2ProyekView }>('GET', `${U}`);
    return r.proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1')!;
  };
  return { t, st, buat, lihat };
}

describe('MT2 audit putaran 8: buat ulang yang dibatalkan atau gagal mengembalikan keputusan lama', () => {
  for (const cara of ['batal', 'gagal'] as const) {
    it(`Ulang lalu ${cara}: potongan lama tetap disetujui dan ikut digabung`, async () => {
      const { t, st, buat, lihat } = await siap();
      await buat();
      await t.diam();
      await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'setuju' });
      expect((await lihat()).keputusan).toBe('setuju');
      // team approves the cost: "ulang" is written, then the run starts
      await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
      expect((await lihat()).keputusan).toBe('ulang');
      st.mode = cara === 'batal' ? 'tahan' : 'gagal';
      await buat();
      if (cara === 'batal') {
        await tunggu(() => st.panggilan === 2);
        await t.panggil('POST', `${U}/gerak/batal`, {});
      }
      await t.diam();
      const p = await lihat();
      expect(p).toMatchObject({ status: 'siap', versi: 1, keputusan: 'setuju' });
      expect(p.alasan).toContain('potongan lama masih dipakai');
      expect((await bacaQc(t.ws, PROYEK))['v1/a1']).not.toHaveProperty('dulu');
    }, 60_000);
  }

  it('keputusan sebelumnya "belum" juga kembali, dan Ulang yang berhasil tidak memulihkan apa pun', async () => {
    const { t, st, buat, lihat } = await siap();
    await buat();
    await t.diam();
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
    st.mode = 'gagal';
    await buat();
    await t.diam();
    expect((await lihat()).keputusan).toBe('belum');
    // a redo that works gives a new clip version with no decision yet
    st.mode = 'ok';
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
    await buat();
    await t.diam();
    expect(await lihat()).toMatchObject({ status: 'siap', versi: 2, keputusan: 'belum' });
  }, 60_000);
});
