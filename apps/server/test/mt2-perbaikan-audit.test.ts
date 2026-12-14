import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMt2Biaya } from '../src/mt2/biaya.js';
import { createMt2Konfirmasi } from '../src/mt2/konfirmasi.js';
import type { Mt2Perkiraan, Mt2ProyekView } from '../src/mt2/kontrak.js';
import { bacaPotongan, bacaQc, klipPath } from '../src/mt2/simpan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { BRAND, PROYEK, buatMp4, semai, tunggu } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;

describe('MT2 perbaikan audit: gerak ulang yang batal / gagal', () => {
  async function siapUlang(gagalLagi = false) {
    const seed = await buatMp4(path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-pa-')), 'x.mp4'), 1.5);
    let panggilan = 0;
    const lepas: (() => void)[] = [];
    const mesin = mesinPalsu({
      gerakkan: async () => {
        panggilan++;
        if (panggilan === 1) return { bytes: seed, model: 'omni-1.2' };
        if (gagalLagi) throw new Error('mesin rusak');
        await new Promise<void>((res) => lepas.push(res));
        return { bytes: seed, model: 'omni-1.2' };
      },
    });
    const t = await siapkanMt2({ mesin });
    await semai(t, { variasi: 1, adegan: 1 });
    const buat = async () => {
      const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${U}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] });
      await t.panggil('POST', `${U}/gerak/buat`, { item: [{ variasi_id: 'v1', kunci: 'a1' }], token: perkiraan.token });
    };
    await buat();
    await t.diam();
    return { t, buat, lepas, panggilan: () => panggilan };
  }

  it('cancelling a redo keeps the old clip (siap, version 1, file still there)', async () => {
    const { t, buat, panggilan } = await siapUlang();
    expect((await bacaPotongan(t.ws, PROYEK))[0]).toMatchObject({ status: 'siap', versi: 1 });
    await buat();
    await tunggu(() => panggilan() === 2);
    await t.panggil('POST', `${U}/gerak/batal`, {});
    await t.diam();
    const p = (await bacaPotongan(t.ws, PROYEK))[0]!;
    expect(p).toMatchObject({ status: 'siap', versi: 1, alasan: null });
    await expect(fsp.stat(klipPath(t.ws, PROYEK, 'v1', 'a1'))).resolves.toBeTruthy();
    const v = await t.panggil<{ proyek: Mt2ProyekView }>('GET', U);
    expect(v.proyek.potongan[0]!.status).toBe('siap');
    expect(Object.keys(await bacaQc(t.ws, PROYEK)).length).toBeGreaterThanOrEqual(0);
  }, 60_000);

  it('a failed redo also keeps the old clip and says why', async () => {
    const { t, buat } = await siapUlang(true);
    await buat();
    await t.diam();
    const p = (await bacaPotongan(t.ws, PROYEK))[0]!;
    expect(p).toMatchObject({ status: 'siap', versi: 1 });
    expect(p.alasan).toMatch(/Buat ulang gagal/);
    await expect(fsp.stat(klipPath(t.ws, PROYEK, 'v1', 'a1'))).resolves.toBeTruthy();
  }, 60_000);

  it('a first-time clip that is cancelled is still batal', async () => {
    const lepas: (() => void)[] = [];
    const t = await siapkanMt2({ mesin: mesinPalsu({ gerakkan: async () => (await new Promise<void>((r) => lepas.push(r)), { bytes: Buffer.alloc(10), model: 'm' }) }) });
    await semai(t, { variasi: 1, adegan: 1 });
    const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${U}/gerak/perkiraan`, {});
    await t.panggil('POST', `${U}/gerak/buat`, { token: perkiraan.token });
    await tunggu(() => lepas.length === 1);
    await t.panggil('POST', `${U}/gerak/batal`, {});
    await t.diam();
    lepas.forEach((f) => f());
    expect((await bacaPotongan(t.ws, PROYEK))[0]).toMatchObject({ status: 'batal', versi: 0 });
  });
});

describe('MT2 perbaikan audit: konfirmasi', () => {
  it('the same token used by two requests at once passes only once', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-kr-'));
    const k = createMt2Konfirmasi({ mesin: mesinPalsu(), biaya: createMt2Biaya({ stateDir: dir, batasHarian: async () => null }) });
    const p = await k.terbit({ jenis: 'adegan', lingkup: 'x', jumlah: 2, rincian: '2 gambar', mesin: 'gpt_image' });
    const hasil = await Promise.allSettled([k.pakai(p.token, 'adegan', 'x'), k.pakai(p.token, 'adegan', 'x'), k.pakai(p.token, 'adegan', 'x')]);
    expect(hasil.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
    expect(hasil.filter((h) => h.status === 'rejected')).toHaveLength(2);
  });

  it('no price = nothing to approve: estimate not within limits, approval refused (409), also one paid call', async () => {
    const tanpa = mesinPalsu({ harga: async () => ({ per_gambar: { gpt_image: null, nano_banana: null }, per_potongan: null, batas_harian: null, catatan_video: null }) });
    const t = await siapkanMt2({ mesin: tanpa });
    const p = await t.mt2.deps.konfirmasi.terbit({ jenis: 'gerak', lingkup: 'a', jumlah: 3, rincian: '3 potongan', mesin: 'omni' });
    expect(p).toMatchObject({ biaya: null, dalam_batas: false });
    await expect(t.mt2.deps.konfirmasi.pakai(p.token, 'gerak', 'a')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Harga .* belum diisi/) });
    await expect(t.mt2.deps.biaya.cekSatu(null)).rejects.toMatchObject({ status: 409 });
  });

  it('per-request cap: shown in the estimate, refused above it, can be cleared; saved via the slot route', async () => {
    const t = await siapkanMt2();
    const d = await t.panggil<{ batas_permintaan: number | null; batas_harian: number | null }>('POST', '/api/ai/mt2-slot/batas', { batas_permintaan: 1000 });
    expect(d).toMatchObject({ batas_permintaan: 1000, batas_harian: null });
    await expect(t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_permintaan: -1 })).rejects.toMatchObject({ status: 422 });
    const k = t.mt2.deps.konfirmasi;
    const p = await k.terbit({ jenis: 'adegan', lingkup: 'a', jumlah: 3, rincian: '3 gambar', mesin: 'gpt_image' }); // 3 x 700 = 2100
    expect(p).toMatchObject({ biaya: 2100, batas_permintaan: 1000, dalam_batas: false });
    await expect(k.pakai(p.token, 'adegan', 'a')).rejects.toMatchObject({ status: 402, code: 'BUDGET_EXCEEDED', message: expect.stringMatching(/sekali jalan/) });
    const kecil = await k.terbit({ jenis: 'adegan', lingkup: 'b', jumlah: 1, rincian: '1 gambar', mesin: 'gpt_image' });
    expect(kecil.dalam_batas).toBe(true);
    await expect(k.pakai(kecil.token, 'adegan', 'b')).resolves.toBeTruthy();
    // setting the daily cap alone does not touch the per-request cap; null clears it
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 5000 });
    expect(await t.mt2.slots.batasPermintaan()).toBe(1000);
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_permintaan: null });
    expect(await t.mt2.slots.batasPermintaan()).toBeNull();
    expect(await t.mt2.slots.batasHarian()).toBe(5000);
  });
});

describe('MT2 perbaikan audit: karakter / lokasi yang dipakai proyek tidak bisa dihapus', () => {
  it('character: dipakai is counted from the projects, delete is refused until the project lets go', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    const daftar = await t.panggil<{ karakter: { karakter_id: string; dipakai: number; revision: number }[] }>('GET', `/api/mt2/brand/${BRAND}/karakter`);
    const k = daftar.karakter.find((x) => x.karakter_id === lad.karakter_id)!;
    expect(k.dipakai).toBe(1);
    await expect(t.panggil('POST', `/api/mt2/brand/${BRAND}/karakter/${k.karakter_id}/hapus`, { expected_revision: k.revision })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/dipakai 1 proyek/) });
  });

  it('location: delete is refused while a project uses it', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    const { pustaka } = await t.panggil<{ pustaka: { revision: number } }>('GET', `/api/mt2/brand/${BRAND}/lokasi`);
    await expect(t.panggil('POST', `/api/mt2/brand/${BRAND}/lokasi/${lad.lokasi_id}/hapus`, { expected_revision: pustaka.revision })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/dipakai 1 proyek/) });
  });
});
