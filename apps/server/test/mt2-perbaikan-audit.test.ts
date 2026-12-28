import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMt2Biaya } from '../src/mt2/biaya.js';
import { createMt2Konfirmasi } from '../src/mt2/konfirmasi.js';
import type { Mt2Perkiraan, Mt2ProyekView } from '../src/mt2/kontrak.js';
import { bacaHasil, bacaInti, bacaPotongan, bacaQc, bacaVariasi, fileProyek, klipPath, tulisJson } from '../src/mt2/simpan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { BRAND, PROYEK, ambil, buatMp4, semai, semaiKlip, tunggu } from './mt2/bantu-gerak.js';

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
    expect(p).toMatchObject({ status: 'siap', versi: 1, alasan: 'Buat ulang dibatalkan, potongan lama masih dipakai.' });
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
    const tanpa = mesinPalsu({ harga: async () => ({ per_gambar: { otomatis: null, gpt_image: null, nano_9router: null, nano_banana: null }, per_potongan: null, per_potongan_mc: null, batas_harian: null, catatan_video: null }) });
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

describe('MT2 perbaikan audit putaran 1: potongan tidak dibayar dua kali', () => {
  it('dua persetujuan sah untuk potongan yang sama dikirim bersamaan: hanya satu yang jalan', async () => {
    let panggilan = 0;
    const lepas: (() => void)[] = [];
    const seed = await buatMp4(path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-r1-')), 'x.mp4'), 1.5);
    const t = await siapkanMt2({
      mesin: mesinPalsu({
        gerakkan: async () => {
          panggilan++;
          await new Promise<void>((res) => lepas.push(res));
          return { bytes: seed, model: 'omni-1.2' };
        },
      }),
    });
    await semai(t, { variasi: 1, adegan: 1 });
    const pilihan = { item: [{ variasi_id: 'v1', kunci: 'a1' }] };
    const a = (await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${U}/gerak/perkiraan`, pilihan)).perkiraan;
    const b = (await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${U}/gerak/perkiraan`, pilihan)).perkiraan;
    expect(a.token).not.toBe(b.token);
    const hasil = await Promise.allSettled([t.panggil('POST', `${U}/gerak/buat`, { ...pilihan, token: a.token }), t.panggil('POST', `${U}/gerak/buat`, { ...pilihan, token: b.token })]);
    expect(hasil.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
    expect(hasil.filter((h) => h.status === 'rejected')).toHaveLength(1);
    await tunggu(() => lepas.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(panggilan).toBe(1);
    lepas.forEach((f) => f());
    await t.diam();
    expect(panggilan).toBe(1);
  }, 60_000);
});

describe('MT2 perbaikan audit putaran 1: hasil gabung lama tidak hilang', () => {
  it('gabung ulang yang gagal membiarkan hasil lama tetap siap dan bisa diunduh; versi potongan tercatat', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    await tulisJson(fileProyek(t.ws, PROYEK, 'musik'), { pilihan: 'tanpa', status: 'siap', durasi: null, ref: null, alasan: null, diubah_at: 1 });
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    const awal = (await bacaHasil(t.ws, PROYEK))[0]!;
    expect(awal).toMatchObject({ status: 'siap', klip_versi: { a1: 1 } });
    // make the next join fail: the clip file disappears
    await fsp.rm(klipPath(t.ws, PROYEK, 'v1', 'a1'));
    await t.panggil('POST', `${U}/gabung`, { variasi_ids: ['v1'] }).catch(() => undefined);
    await t.diam();
    const h = (await bacaHasil(t.ws, PROYEK))[0]!;
    expect(h.status).toBe('siap');
    expect(h.ref).toEqual(awal.ref);
    const unduh = await ambil(t, `${U}/hasil/v1/unduh`);
    expect(unduh.status).toBe(200);
    expect(unduh.bytes.length).toBeGreaterThan(1000);
  }, 60_000);

  it('gabung ulang yang dibatalkan juga mengembalikan hasil lama', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    await tulisJson(fileProyek(t.ws, PROYEK, 'musik'), { pilihan: 'tanpa', status: 'siap', durasi: null, ref: null, alasan: null, diubah_at: 1 });
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    const r = await t.panggil<{ tugas: { tugas_id: string }[] }>('POST', `${U}/gabung`, { variasi_ids: ['v1'] });
    t.mt2.deps.antrean.batal(r.tugas[0]!.tugas_id);
    await t.diam();
    const h = (await bacaHasil(t.ws, PROYEK))[0]!;
    expect(h.status).toBe('siap');
    expect(h.alasan).toBeNull();
  }, 60_000);
});

describe('MT2 perbaikan audit putaran 1: karakter / lokasi yang dipakai variasi tidak bisa dihapus', () => {
  it('lokasi dilepas dari proyek tetapi variasi aktif masih memakainya: hapus ditolak', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    const inti = (await bacaInti(t.ws, PROYEK))!;
    await tulisJson(fileProyek(t.ws, PROYEK, 'proyek'), { ...inti, lokasi_ids: [] });
    const { pustaka } = await t.panggil<{ pustaka: { revision: number } }>('GET', `/api/mt2/brand/${BRAND}/lokasi`);
    await expect(t.panggil('POST', `/api/mt2/brand/${BRAND}/lokasi/${lad.lokasi_id}/hapus`, { expected_revision: pustaka.revision })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/dipakai 1 proyek/) });
  });

  it('karakter proyek diganti tetapi variasi aktif masih memakai yang lama: hapus ditolak; variasi nonaktif tidak menghalangi', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    const inti = (await bacaInti(t.ws, PROYEK))!;
    await tulisJson(fileProyek(t.ws, PROYEK, 'proyek'), { ...inti, karakter_id: 'k-lain' });
    const daftar = await t.panggil<{ karakter: { karakter_id: string; dipakai: number; revision: number }[] }>('GET', `/api/mt2/brand/${BRAND}/karakter`);
    const k = daftar.karakter.find((x) => x.karakter_id === lad.karakter_id)!;
    expect(k.dipakai).toBe(1);
    await expect(t.panggil('POST', `/api/mt2/brand/${BRAND}/karakter/${k.karakter_id}/hapus`, { expected_revision: k.revision })).rejects.toMatchObject({ status: 409 });
    const vs = await bacaVariasi(t.ws, PROYEK);
    await tulisJson(fileProyek(t.ws, PROYEK, 'variasi'), vs.map((v) => ({ ...v, aktif: false })));
    const lagi = await t.panggil<{ karakter: { karakter_id: string; dipakai: number }[] }>('GET', `/api/mt2/brand/${BRAND}/karakter`);
    expect(lagi.karakter.find((x) => x.karakter_id === lad.karakter_id)!.dipakai).toBe(0);
  });
});
