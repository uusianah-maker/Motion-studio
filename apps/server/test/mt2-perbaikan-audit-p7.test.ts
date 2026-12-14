import { describe, expect, it } from 'vitest';
import type { Mt2GambarAdegan } from '../src/mt2/kontrak.js';
import { bacaAdegan, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, semai } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;

describe('MT2 audit putaran 7: pesan saat gambar adegan belum disetujui', () => {
  it('memakai "V1 adegan 1" dan menyuruh menyetujui di langkah 5, tanpa kode V1/a1', async () => {
    const t = await siapkanMt2();
    await semai(t, { variasi: 1, adegan: 1 });
    const a = await bacaAdegan(t.ws, PROYEK);
    a.find((q) => q.variasi_id === 'v1' && q.kunci === 'a1')!.keputusan = 'belum';
    await tulisJson(fileProyek(t.ws, PROYEK, 'adegan'), a as Mt2GambarAdegan[]);
    const e = await t.panggil('POST', `${U}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] }).catch((y: Error & { status?: number }) => y);
    expect(e).toMatchObject({ status: 409, message: expect.stringContaining('V1 adegan 1') });
    expect((e as Error).message).toContain('langkah 5');
    expect((e as Error).message).not.toContain('V1/a1');
  }, 60_000);
});
