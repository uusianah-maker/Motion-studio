// Motion Transfer in 4 steps (owner 30 Des): the reference video is used whole = one picture + one clip per
// variation, and a finished clip is joined with the music by itself.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { engineJobDir, readTransferView, tandaiTransferUtuh } from '../src/core.js';
import { argsPotongContoh, percepatanContoh } from '../src/mt2/gerak.js';
import { bacaAdegan, bacaHasil, bacaPotongan, bacaQc, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { JOB, PROYEK, semai } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;

describe('MT2 video contoh utuh', () => {
  it('one scene up to 18.5 s, equal parts above it; hard cuts in the video are reported', async () => {
    const t = await siapkanMt2({ mesin: mesinPalsu() });
    await semai(t, { variasi: 1, adegan: 1 });
    const file = path.join(engineJobDir(t.ws, PROYEK, JOB), 'out', 'transfer.json');
    const isi = async (durasi: number, batas: number[]) => {
      const adegan = batas.slice(1).map((sampai, i) => ({ no: i + 1, dari: batas[i], sampai, durasi: sampai - batas[i]!, gambar: `adegan/a${i + 1}.png`, prompt_gambar: `p${i + 1}`, prompt_gerak: 'g' }));
      await fsp.writeFile(file, JSON.stringify({ schema: 'engine-transfer/1', referensi: 'c.mp4', durasi, produk: '', catatan: '', adegan }));
      return readTransferView(t.ws, PROYEK, JOB);
    };
    await tandaiTransferUtuh(t.ws, PROYEK, JOB);
    const a = await isi(17.14, [0, 3.43, 6.85, 10.28, 13.71, 17.14]);
    expect(a).toMatchObject({ utuh: true, ganti_adegan: false });
    expect(a.adegan).toMatchObject([{ id: '1', dari: 0, sampai: 17.14, gambar_no: 1 }]);
    const b = await isi(30, [0, 2, 6, 10, 14, 18, 22, 26, 30]);
    expect(b.ganti_adegan).toBe(true);
    expect(b.adegan.map((s) => [s.id, s.dari, s.sampai, s.gambar_no])).toEqual([
      ['1', 0, 15, 1],
      ['2', 15, 30, 5],
    ]);
  });

  it('a video over 15 s is sent a little faster instead of losing its end', () => {
    expect(percepatanContoh(14.05)).toBe(1);
    expect(percepatanContoh(17.14)).toBeCloseTo(1.1427, 3);
    const p = argsPotongContoh({ masuk: 'a', dari: 0, detik: 15, keluar: 'b', crf: 26, cepat: 17.14 / 15 }).join(' ');
    expect(p).toContain('setpts=PTS/1.1427,scale=');
    expect(p).toContain('atempo=1.1427');
    expect(argsPotongContoh({ masuk: 'a', dari: 0, detik: 14, keluar: 'b', crf: 26, cepat: 1 }).join(' ')).not.toMatch(/setpts|atempo/);
  });

  it('the finished clip is accepted and joined by itself; another reference video starts clean', async () => {
    const t = await siapkanMt2({ publicOrigin: 'https://situs.contoh', mesin: mesinPalsu({ gerakPersis: async () => ({ bytes: lad.mp4, model: 'motion-control' }) }) });
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await tandaiTransferUtuh(t.ws, PROYEK, JOB);
    type P = { proyek: { inti: { revision: number } } };
    const rev = async () => (await t.panggil<P>('GET', U)).proyek.inti.revision;
    await t.panggil('POST', `${U}/atur`, { expected_revision: await rev(), mesin_gerak: 'motion_control' });
    await t.panggil('POST', `${U}/musik`, { pilihan: 'tanpa' });
    const { perkiraan } = await t.panggil<{ perkiraan: { token: string; jumlah: number } }>('POST', `${U}/gerak/perkiraan`, {});
    expect(perkiraan.jumlah).toBe(1);
    await t.panggil('POST', `${U}/gerak/buat`, { token: perkiraan.token });
    await t.diam();
    expect(await bacaHasil(t.ws, PROYEK)).toMatchObject([{ variasi_id: 'v1', status: 'siap', ref: { media_id: expect.any(String) } }]);
    // scoring still runs and keeps the acceptance
    expect((await bacaQc(t.ws, PROYEK))['v1/a1']).toMatchObject({ keputusan: 'setuju', qc: { total: expect.any(Number) } });

    const baru = 'AYS-20261230-099';
    const asal = engineJobDir(t.ws, PROYEK, JOB);
    await fsp.cp(asal, engineJobDir(t.ws, PROYEK, baru), { recursive: true });
    const st = JSON.parse(await fsp.readFile(path.join(asal, 'status.json'), 'utf8')) as object;
    await tulisJson(path.join(engineJobDir(t.ws, PROYEK, baru), 'status.json'), { ...st, job_id: baru });
    await t.panggil('POST', `${U}/atur`, { expected_revision: await rev(), transfer_job_id: baru, utuh: true });
    expect([await bacaAdegan(t.ws, PROYEK), await bacaPotongan(t.ws, PROYEK), await bacaHasil(t.ws, PROYEK)]).toEqual([[], [], []]);
  }, 60_000);

  it('a new project starts with the person, place and face choice of the last one of the brand', async () => {
    const t = await siapkanMt2({ mesin: mesinPalsu() });
    await semai(t, { variasi: 1, adegan: 1 });
    const inti = JSON.parse(await fsp.readFile(fileProyek(t.ws, PROYEK, 'proyek'), 'utf8')) as { brand_id: string; karakter_id: string; lokasi_ids: string[] };
    await tulisJson(fileProyek(t.ws, PROYEK, 'proyek'), { ...inti, wajah: 'tanpa' });
    type P = { proyek: { inti: Record<string, unknown> } };
    const p = await t.panggil<P>('POST', '/api/mt2/proyek', { nama: 'Baru', brand_id: inti.brand_id });
    expect(p.proyek.inti).toMatchObject({ karakter_id: inti.karakter_id, lokasi_ids: inti.lokasi_ids, wajah: 'tanpa', transfer_job_id: null });
    const lain = await t.panggil<P>('POST', '/api/mt2/proyek', { nama: 'Lain', brand_id: 'b-lain' });
    expect(lain.proyek.inti).toMatchObject({ karakter_id: null, lokasi_ids: [] });
  });
});
