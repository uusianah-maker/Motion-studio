import { describe, expect, it } from 'vitest';
import type { Mt2GambarAdegan } from '../src/mt2/kontrak.js';
import { bacaAdegan, bacaPotongan, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, semai, semaiKlip } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;

describe('MT2 audit putaran 6: gambar adegan dibuat ulang tapi belum disetujui', () => {
  it('langkah 6 tidak bilang "semua selesai", tapi menyuruh menyetujui gambar baru di langkah 5', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    const pot = await bacaPotongan(t.ws, PROYEK);
    pot[0]!.adegan_versi = 1;
    await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), pot);
    const a = await bacaAdegan(t.ws, PROYEK);
    const x = a.find((q) => q.variasi_id === 'v1' && q.kunci === 'a1')!;
    x.gambar.versi = 2;
    x.keputusan = 'belum';
    await tulisJson(fileProyek(t.ws, PROYEK, 'adegan'), a as Mt2GambarAdegan[]);
    const e = await t.panggil('POST', `${U}/gerak/perkiraan`, {}).catch((y: Error & { status?: number }) => y);
    expect(e).toMatchObject({ status: 409, message: expect.stringContaining('langkah 5') });
    expect((e as Error).message).not.toContain('Semua potongan sudah selesai');
  }, 60_000);
});
