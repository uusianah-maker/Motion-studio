import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Mt2ProyekView } from '../src/mt2/kontrak.js';
import { Mt2MesinError } from '../src/mt2/kontrak.js';
import { bacaPotongan } from '../src/mt2/simpan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, buatMp4, semai, tunggu } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;
const item = { variasi_id: 'v1', kunci: 'a1' };

async function siap() {
  const mp4 = await buatMp4(path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-p9-')), 'x.mp4'), 1.2);
  const st = { mode: 'ok' as 'ok' | 'tahan', panggilan: 0 };
  const mesin = mesinPalsu({
    gerakkan: async (i) => {
      st.panggilan++;
      if (st.mode === 'tahan') {
        await new Promise<void>((_res, rej) => {
          if (i.signal?.aborted) rej(new Mt2MesinError('Dibatalkan', 'batal'));
          i.signal?.addEventListener('abort', () => rej(new Mt2MesinError('Dibatalkan', 'batal')));
        });
      }
      return { bytes: mp4, model: 'omni-1.2' };
    },
  });
  const t = await siapkanMt2({ mesin });
  await semai(t, { variasi: 1, adegan: 1 });
  const buat = async () => {
    const { perkiraan } = await t.panggil<{ perkiraan: { token: string } }>('POST', `${U}/gerak/perkiraan`, { item: [item] });
    return t.panggil<{ proyek: Mt2ProyekView }>('POST', `${U}/gerak/buat`, { item: [item], token: perkiraan.token });
  };
  const lihat = async () => (await t.panggil<{ proyek: Mt2ProyekView }>('GET', U)).proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1')!;
  return { t, st, buat, lihat };
}

describe('MT2 audit putaran 9', () => {
  it('keputusan bisa dikembalikan ke "belum" (dipakai kalau pembuatan ulang ditolak server)', async () => {
    const { t, buat, lihat } = await siap();
    await buat();
    await t.diam();
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
    expect((await lihat()).keputusan).toBe('ulang');
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'belum' });
    expect((await lihat()).keputusan).toBe('belum');
    await expect(t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'sembarang' })).rejects.toMatchObject({ status: 400 });
  }, 60_000);

  it('catatan "Buat ulang dibatalkan" hilang begitu potongan lama disetujui lagi', async () => {
    const { t, st, buat, lihat } = await siap();
    await buat();
    await t.diam();
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
    st.mode = 'tahan';
    await buat();
    await tunggu(() => st.panggilan === 2);
    await t.panggil('POST', `${U}/gerak/batal`, {});
    await t.diam();
    expect((await lihat()).alasan).toContain('Buat ulang dibatalkan');
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'setuju' });
    const p = await lihat();
    expect(p).toMatchObject({ status: 'siap', versi: 1, keputusan: 'setuju', alasan: null });
    expect((await bacaPotongan(t.ws, PROYEK))[0]!.alasan).toBeNull();
  }, 60_000);
});
