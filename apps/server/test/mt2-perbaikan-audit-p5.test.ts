import { describe, expect, it } from 'vitest';
import type { Mt2GambarAdegan, Mt2Perkiraan, Mt2ProyekView } from '../src/mt2/kontrak.js';
import { bacaAdegan, bacaHasil, bacaPotongan, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, semai, semaiKlip } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;
const lihat = async (t: Awaited<ReturnType<typeof siapkanMt2>>) => (await t.panggil<{ proyek: Mt2ProyekView }>('GET', U)).proyek;
const tanpaMusik = (t: Awaited<ReturnType<typeof siapkanMt2>>) => tulisJson(fileProyek(t.ws, PROYEK, 'musik'), { pilihan: 'tanpa', status: 'siap', durasi: null, ref: null, alasan: null, diubah_at: 1 });

/** The clip of v1/a1 was made from picture version 1; the picture was redone since (version 2) and approved again. */
async function gambarDiganti(t: Awaited<ReturnType<typeof siapkanMt2>>) {
  const pot = await bacaPotongan(t.ws, PROYEK);
  pot.find((p) => p.kunci === 'a1')!.adegan_versi = 1;
  await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), pot);
  const a = await bacaAdegan(t.ws, PROYEK);
  a.find((q) => q.variasi_id === 'v1' && q.kunci === 'a1')!.gambar.versi = 2;
  await tulisJson(fileProyek(t.ws, PROYEK, 'adegan'), a as Mt2GambarAdegan[]);
}

describe('MT2 audit putaran 5: gabung tidak memakai potongan dari gambar adegan lama', () => {
  it('server menolak menggabung potongan yang dibuat dari gambar adegan yang sudah diganti, dengan alasan jelas', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    await semaiKlip(t, lad, { setuju: true });
    await tanpaMusik(t);
    await gambarDiganti(t);
    await expect(t.panggil('POST', `${U}/gabung`, { variasi_ids: ['v1'] })).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('gambar adegan yang sudah diganti'),
    });
    expect((await bacaHasil(t.ws, PROYEK)).find((h) => h.status === 'siap')).toBeUndefined();
  }, 60_000);

  it('sesudah digerakkan ulang dan disetujui lagi, gabung jalan', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    await tanpaMusik(t);
    await gambarDiganti(t);
    const pot = await bacaPotongan(t.ws, PROYEK);
    pot[0]!.adegan_versi = 2; // made again from the new picture
    await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), pot);
    const r = await t.panggil<{ ditolak: unknown[] }>('POST', `${U}/gabung`, {});
    expect(r.ditolak).toEqual([]);
    await t.diam();
    expect((await bacaHasil(t.ws, PROYEK))[0]).toMatchObject({ status: 'siap' });
  }, 60_000);
});

describe('MT2 audit putaran 5: video lama berisi potongan yang ditolak tim = usang', () => {
  it('Ulang atau ganti manual (keputusan "belum"/"ulang") sesudah digabung membuat langkah 8 perlu dicek', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    await semaiKlip(t, lad, { setuju: true });
    await tanpaMusik(t);
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    expect((await lihat(t)).langkah.gabung).toBe('selesai');
    // team presses "Ulang": decision changes, new clip version not approved yet
    const pot = await bacaPotongan(t.ws, PROYEK);
    pot[0]!.versi = 2;
    pot[0]!.keputusan = 'belum';
    await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), pot);
    const v = await lihat(t);
    expect(v.langkah.gabung).toBe('perlu_dicek');
    expect(v.langkah.qc).toBe('perlu_dicek');
  }, 60_000);

  it('keputusan "ulang" pada versi yang sama juga membuat hasil usang', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    await tanpaMusik(t);
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
    expect((await lihat(t)).langkah.gabung).toBe('perlu_dicek');
  }, 60_000);
});

describe('MT2 audit putaran 5: kalimat "Sebelum mulai" di langkah 6', () => {
  it('semua potongan selesai: bukan "tidak ada gambar yang disetujui"', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    const e = await t.panggil('POST', `${U}/gerak/perkiraan`, {}).catch((x: Error & { status?: number }) => x);
    expect(e).toMatchObject({ status: 409, message: expect.stringContaining('Semua potongan sudah selesai') });
    expect((e as Error).message).not.toContain('Tidak ada gambar adegan yang disetujui');
  }, 60_000);

  it('belum ada gambar adegan yang disetujui: kalimat lama tetap', async () => {
    const t = await siapkanMt2();
    await semai(t, { variasi: 1, adegan: 1 });
    const a = await bacaAdegan(t.ws, PROYEK);
    for (const x of a) x.keputusan = 'belum';
    await tulisJson(fileProyek(t.ws, PROYEK, 'adegan'), a);
    await expect(t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${U}/gerak/perkiraan`, {})).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('Tidak ada gambar adegan yang disetujui'),
    });
  }, 60_000);
});
