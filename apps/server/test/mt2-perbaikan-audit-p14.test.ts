import { describe, expect, it } from 'vitest';
import type { Mt2GambarAdegan, Mt2ProyekView, Mt2Variasi } from '../src/mt2/kontrak.js';
import { bacaAdegan, bacaVariasi, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, semai, semaiKlip } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;
const lihat = async (t: Awaited<ReturnType<typeof siapkanMt2>>) => (await t.panggil<{ proyek: Mt2ProyekView }>('GET', U)).proyek;

/** V1 and V2 are finished and approved; V3 is added later: its scene pictures are ready but not approved, and it has no clip at all. */
async function tambahV3(t: Awaited<ReturnType<typeof siapkanMt2>>) {
  const lad = await semai(t, { variasi: 2, adegan: 2 });
  await semaiKlip(t, lad, { setuju: true });
  const vs = await bacaVariasi(t.ws, PROYEK);
  await tulisJson(fileProyek(t.ws, PROYEK, 'variasi'), [...vs, { ...vs[0]!, variasi_id: 'v3' } as Mt2Variasi]);
  const a = await bacaAdegan(t.ws, PROYEK);
  const baru = a.filter((x) => x.variasi_id === 'v1').map((x) => ({ ...x, variasi_id: 'v3', keputusan: 'belum' as const, gambar: { ...x.gambar } }));
  await tulisJson(fileProyek(t.ws, PROYEK, 'adegan'), [...a, ...baru] as Mt2GambarAdegan[]);
}

describe('MT2 audit putaran 14: variasi baru yang gambarnya belum disetujui', () => {
  it('langkah 6 tidak bilang "semua selesai", tapi menyuruh menyetujui gambar di langkah 5', async () => {
    const t = await siapkanMt2();
    await tambahV3(t);
    const e = await t.panggil('POST', `${U}/gerak/perkiraan`, {}).catch((x: Error & { status?: number }) => x);
    expect(e).toMatchObject({ status: 409, message: expect.stringContaining('langkah 5') });
    expect((e as Error).message).not.toContain('Semua potongan sudah selesai');
  }, 60_000);

  it('Cek mutu dan Gerakkan tidak bertanda selesai selama V3 belum punya potongan', async () => {
    const t = await siapkanMt2();
    await tambahV3(t);
    const l = (await lihat(t)).langkah;
    expect(l.gerak).toBe('perlu_dicek');
    expect(l.qc).toBe('perlu_dicek');
    expect(l.adegan).toBe('perlu_dicek');
  }, 60_000);

  it('tanpa variasi baru: Cek mutu tetap selesai kalau semua disetujui', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 2, adegan: 2 });
    await semaiKlip(t, lad, { setuju: true });
    const l = (await lihat(t)).langkah;
    expect(l.gerak).toBe('selesai');
    expect(l.qc).toBe('selesai');
  }, 60_000);
});
