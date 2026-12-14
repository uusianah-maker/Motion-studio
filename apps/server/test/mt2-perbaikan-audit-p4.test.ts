import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Mt2GambarAdegan, Mt2Perkiraan, Mt2ProyekView } from '../src/mt2/kontrak.js';
import { kembaliSemulaHasil } from '../src/mt2/gabung.js';
import { bacaAdegan, bacaHasil, bacaPotongan, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, buatMp4, semai, semaiKlip } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;
const lihat = async (t: Awaited<ReturnType<typeof siapkanMt2>>) => (await t.panggil<{ proyek: Mt2ProyekView }>('GET', U)).proyek;

/** Redo the scene picture of v1/a1 (version 2) and approve it. */
async function ulangiGambar(t: Awaited<ReturnType<typeof siapkanMt2>>) {
  const a = await bacaAdegan(t.ws, PROYEK);
  const x = a.find((q) => q.variasi_id === 'v1' && q.kunci === 'a1')!;
  x.gambar.versi = 2;
  x.keputusan = 'setuju';
  await tulisJson(fileProyek(t.ws, PROYEK, 'adegan'), a as Mt2GambarAdegan[]);
}

describe('MT2 audit putaran 4: potongan dari gambar adegan yang sudah diganti', () => {
  it('potongan mencatat versi gambar adegan; gambar dibuat ulang sesudahnya = langkah 6-8 perlu dicek dan bisa digerakkan lagi', async () => {
    const seed = await buatMp4(path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-p4-')), 'x.mp4'), 1.5);
    const t = await siapkanMt2({ mesin: mesinPalsu({ gerakkan: async () => ({ bytes: seed, model: 'omni-1.2' }) }) });
    await semai(t, { variasi: 1, adegan: 1 });
    const minta = async () => {
      const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${U}/gerak/perkiraan`, {});
      await t.panggil('POST', `${U}/gerak/buat`, { token: perkiraan.token });
      await t.diam();
    };
    await minta();
    expect((await bacaPotongan(t.ws, PROYEK))[0]).toMatchObject({ status: 'siap', versi: 1, adegan_versi: 1 });
    // setujui potongan supaya langkah 6-7 bisa selesai
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'setuju' });
    // tanpa perubahan gambar: tidak ada yang perlu digerakkan
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, {})).rejects.toMatchObject({ status: 409 });

    await ulangiGambar(t);
    const v = await lihat(t);
    expect(v.langkah.gerak).toBe('perlu_dicek');
    expect(v.langkah.qc).not.toBe('selesai');
    // sekarang bisa digerakkan ulang tanpa memilih satu per satu
    const p = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${U}/gerak/perkiraan`, {});
    expect(p.perkiraan.jumlah).toBe(1);
    await minta();
    expect((await bacaPotongan(t.ws, PROYEK))[0]).toMatchObject({ status: 'siap', versi: 2, adegan_versi: 2 });
    expect((await lihat(t)).langkah.gerak).toBe('selesai');
  }, 60_000);

  it('potongan lama tanpa catatan versi tidak dianggap usang; langkah 8 ikut perlu dicek bila hasil gabung sudah usang', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    await tulisJson(fileProyek(t.ws, PROYEK, 'musik'), { pilihan: 'tanpa', status: 'siap', durasi: null, ref: null, alasan: null, diubah_at: 1 });
    await ulangiGambar(t);
    expect((await lihat(t)).langkah.gerak).toBe('selesai'); // tanpa catatan versi: tidak ditandai
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    expect((await lihat(t)).langkah.gabung).toBe('selesai');
    // potongan diganti sesudah digabung (versi 2, disetujui lagi)
    const pot = await bacaPotongan(t.ws, PROYEK);
    pot[0]!.versi = 2;
    await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), pot);
    const qcFile = fileProyek(t.ws, PROYEK, 'qc');
    const qc = JSON.parse(await fsp.readFile(qcFile, 'utf8')) as Record<string, { versi: number }>;
    qc['v1/a1']!.versi = 2;
    await tulisJson(qcFile, qc);
    expect((await bacaHasil(t.ws, PROYEK))[0]!.klip_versi).toEqual({ a1: 1 });
    expect((await lihat(t)).langkah.gabung).toBe('perlu_dicek');
  }, 60_000);
});

describe('MT2 audit putaran 4: gabung pertama yang dibatalkan bukan kegagalan', () => {
  it('hasil pertama yang dibatalkan kembali ke "belum" tanpa pesan gagal; yang gagal sungguhan tetap gagal; hasil lama tetap siap', async () => {
    const t = await siapkanMt2();
    const dasar = { variasi_id: 'v1', durasi: null, skor_rata: null, ref: null, nama_file: null, alasan: null, dibuat_at: null } as const;
    const batal = { ...dasar, status: 'menggabung' as const };
    await kembaliSemulaHasil(t.ws, PROYEK, batal, 'batal', 'Dibatalkan');
    expect(batal).toMatchObject({ status: 'belum', alasan: null });
    const gagal = { ...dasar, status: 'menggabung' as const };
    await kembaliSemulaHasil(t.ws, PROYEK, gagal, 'gagal', 'FFmpeg rusak');
    expect(gagal).toMatchObject({ status: 'gagal', alasan: 'FFmpeg rusak' });
  });

  it('langkah 8 tidak merah dan tidak "perlu dicek" bila satu-satunya hasil hanya "belum"', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    await tulisJson(fileProyek(t.ws, PROYEK, 'hasil'), [{ variasi_id: 'v1', status: 'belum', durasi: null, skor_rata: null, ref: null, nama_file: null, alasan: null, dibuat_at: null }]);
    expect((await lihat(t)).langkah.gabung).toBe('belum');
  });
});
