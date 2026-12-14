import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { indonesiakan } from '../src/mt2/mesin.js';
import { createMt2Antrean } from '../src/mt2/antrean.js';
import { createMt2Biaya } from '../src/mt2/biaya.js';
import { createMt2Konfirmasi } from '../src/mt2/konfirmasi.js';
import { type Mt2Karakter, type Mt2Perkiraan, type Mt2PustakaLokasi, type Mt2Tugas } from '../src/mt2/kontrak.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { polosPng, wajahPng } from './mt2/gambar-uji.js';

type T = Awaited<ReturnType<typeof siapkanMt2>>;
const L = '/api/mt2/brand/b1/lokasi';
const K = '/api/mt2/brand/b1/karakter';

/** An engine that holds every call until `lepas()`; counts how many were paid for. */
function mesinTahan() {
  let panggilan = 0;
  const menunggu: (() => void)[] = [];
  const mesin = mesinPalsu({
    buatGambar: async () => {
      panggilan++;
      await new Promise<void>((res) => menunggu.push(res));
      return { bytes: polosPng(40 + panggilan, 80, 120), mime: 'image/png', model: 'gpt-image-1' };
    },
  });
  return { mesin, panggilan: () => panggilan, lepas: () => menunggu.splice(0).forEach((f) => f()) };
}
const tungguSampai = async (cek: () => boolean) => {
  for (let i = 0; i < 300 && !cek(); i++) await new Promise((r) => setTimeout(r, 10));
};
const perkiraanLokasi = async (t: T, pilihan: Record<string, unknown>) => (await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${L}/perkiraan`, pilihan)).perkiraan;
const buatLokasi = (t: T, pilihan: Record<string, unknown>, token: string) => t.panggil<{ pustaka: Mt2PustakaLokasi; tugas: Mt2Tugas[] }>('POST', `${L}/buat`, { ...pilihan, token });

describe('MT2 putaran 2: Karakter dan Lokasi tidak dibayar dua kali', () => {
  it('karakter: dua persetujuan sah untuk sudut yang sama dikirim bersamaan, hanya satu yang jalan', async () => {
    const m = mesinTahan();
    const t = await siapkanMt2({ mesin: m.mesin });
    const k = (await t.panggil<{ karakter: Mt2Karakter }>('POST', K, { nama: 'Ayu', persetujuan_talent: true })).karakter;
    await t.panggil('POST', `${K}/${k.karakter_id}/foto`, wajahPng(0));
    const pilihan = { bagian: 'muka', sudut: ['depan'] };
    const a = (await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${K}/${k.karakter_id}/perkiraan`, pilihan)).perkiraan;
    const b = (await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${K}/${k.karakter_id}/perkiraan`, pilihan)).perkiraan;
    expect(a.token).not.toBe(b.token);
    const hasil = await Promise.allSettled([t.panggil('POST', `${K}/${k.karakter_id}/buat`, { ...pilihan, token: a.token }), t.panggil('POST', `${K}/${k.karakter_id}/buat`, { ...pilihan, token: b.token })]);
    expect(hasil.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
    expect(hasil.filter((h) => h.status === 'rejected')).toHaveLength(1);
    await tungguSampai(() => m.panggilan() >= 1);
    await new Promise((r) => setTimeout(r, 60));
    expect(m.panggilan()).toBe(1);
    m.lepas();
    await t.diam();
    expect(m.panggilan()).toBe(1);
  });

  it('lokasi: buat ulang lokasi yang sama dengan dua persetujuan bersamaan, hanya satu yang jalan', async () => {
    const m = mesinTahan();
    const t = await siapkanMt2({ mesin: m.mesin });
    const awal = await perkiraanLokasi(t, { preset_ids: ['kafe'] });
    const r0 = await buatLokasi(t, { preset_ids: ['kafe'] }, awal.token);
    await tungguSampai(() => m.panggilan() >= 1);
    m.lepas();
    await t.diam();
    const id = r0.pustaka.lokasi[0]!.lokasi_id;
    const pilihan = { ulang_ids: [id] };
    const a = await perkiraanLokasi(t, pilihan);
    const b = await perkiraanLokasi(t, pilihan);
    const sebelum = m.panggilan();
    const hasil = await Promise.allSettled([buatLokasi(t, pilihan, a.token), buatLokasi(t, pilihan, b.token)]);
    expect(hasil.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
    await tungguSampai(() => m.panggilan() > sebelum);
    await new Promise((r) => setTimeout(r, 60));
    expect(m.panggilan()).toBe(sebelum + 1);
    m.lepas();
    await t.diam();
  });

  it('lokasi: lokasi bawaan yang sama dengan dua persetujuan bersamaan tidak jadi kembar dan tidak dibayar dua kali', async () => {
    const m = mesinTahan();
    const t = await siapkanMt2({ mesin: m.mesin });
    const pilihan = { preset_ids: ['pantai'] };
    const a = await perkiraanLokasi(t, pilihan);
    const b = await perkiraanLokasi(t, pilihan);
    const hasil = await Promise.allSettled([buatLokasi(t, pilihan, a.token), buatLokasi(t, pilihan, b.token)]);
    expect(hasil.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
    await tungguSampai(() => m.panggilan() >= 1);
    await new Promise((r) => setTimeout(r, 60));
    m.lepas();
    await t.diam();
    expect(m.panggilan()).toBe(1);
    const p = (await t.panggil<{ pustaka: Mt2PustakaLokasi }>('GET', L)).pustaka;
    expect(p.lokasi.filter((l) => l.preset_id === 'pantai')).toHaveLength(1);
  });
});

describe('MT2 putaran 2: batas biaya harian ikut menghitung pekerjaan yang sudah disetujui tapi belum selesai', () => {
  it('dua persetujuan masing-masing di bawah batas: yang kedua ditolak 402 saat yang pertama masih jalan', async () => {
    const m = mesinTahan();
    const t = await siapkanMt2({ mesin: m.mesin });
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 1000 });
    const a = await perkiraanLokasi(t, { preset_ids: ['pantai'] });
    const b = await perkiraanLokasi(t, { preset_ids: ['kafe'] });
    expect(a.dalam_batas && b.dalam_batas).toBe(true); // 700 each, cap 1000: each looks fine alone
    await buatLokasi(t, { preset_ids: ['pantai'] }, a.token);
    await expect(buatLokasi(t, { preset_ids: ['kafe'] }, b.token)).rejects.toMatchObject({ status: 402, code: 'BUDGET_EXCEEDED' });
    // a new estimate already counts the work in progress
    const c = await perkiraanLokasi(t, { preset_ids: ['kafe'] });
    expect(c.dalam_batas).toBe(false);
    expect(c.hari_ini.terpakai).toBe(700);
    await tungguSampai(() => m.panggilan() >= 1);
    m.lepas();
    await t.diam();
    expect(m.panggilan()).toBe(1);
  });

  it('dua persetujuan yang dikirim bersamaan (lokasi dan karakter): total tidak melewati batas', async () => {
    const m = mesinTahan();
    const t = await siapkanMt2({ mesin: m.mesin });
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 1000 });
    const k = (await t.panggil<{ karakter: Mt2Karakter }>('POST', K, { nama: 'Ayu', persetujuan_talent: true })).karakter;
    await t.panggil('POST', `${K}/${k.karakter_id}/foto`, wajahPng(0));
    const pk = { bagian: 'muka', sudut: ['depan'] };
    const a = (await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${K}/${k.karakter_id}/perkiraan`, pk)).perkiraan;
    const b = await perkiraanLokasi(t, { preset_ids: ['pantai'] });
    const hasil = await Promise.allSettled([t.panggil('POST', `${K}/${k.karakter_id}/buat`, { ...pk, token: a.token }), buatLokasi(t, { preset_ids: ['pantai'] }, b.token)]);
    expect(hasil.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
    await tungguSampai(() => m.panggilan() >= 1);
    await new Promise((r) => setTimeout(r, 60));
    m.lepas();
    await t.diam();
    expect(m.panggilan()).toBe(1);
  });

  it('biayaAktif turun lagi saat tugas selesai atau dibatalkan (tidak ada saldo yang tertahan)', async () => {
    const q = createMt2Antrean();
    let lepas: () => void = () => undefined;
    const t1 = q.tambah({ jenis: 'lokasi', jalur: 'ai', project_id: null, brand_id: 'b', label: 'x', sasaran: 'lokasi/1', harga: 700, jalan: () => new Promise<void>((r) => (lepas = r)) });
    const t2 = q.tambah({ jenis: 'lokasi', jalur: 'ai', project_id: null, brand_id: 'b', label: 'y', sasaran: 'lokasi/2', harga: 300, jalan: () => new Promise<void>(() => undefined) });
    expect(q.biayaAktif()).toBe(1000);
    q.batal(t2.tugas_id);
    expect(q.biayaAktif()).toBe(700);
    await new Promise((r) => setTimeout(r, 10));
    lepas();
    await q.diam();
    expect(q.biayaAktif()).toBe(0);
    expect(t1.tugas_id).not.toBe(t2.tugas_id);
  });

  it('konfirmasi: tanpa pekerjaan menunggu perilaku lama tetap (terpakai + biaya <= batas)', async () => {
    const dir = await fsp.mkdtemp(path.join((await import('node:os')).tmpdir(), 'msc-mt2-p2-'));
    const k = createMt2Konfirmasi({ mesin: mesinPalsu(), biaya: createMt2Biaya({ stateDir: dir, batasHarian: async () => 1000 }) });
    const p = await k.terbit({ jenis: 'lokasi', lingkup: ['a'], jumlah: 1, rincian: 'x', mesin: 'gpt_image' });
    expect(p.dalam_batas).toBe(true);
    await expect(k.pakai(p.token, 'lokasi', ['a'])).resolves.toMatchObject({ biaya: 700 });
  });
});

describe('MT2 putaran 2: pesan penyedia berbahasa Indonesia', () => {
  it('kalimat Inggris dari penyedia diterjemahkan atau dibuang, kalimat sendiri tetap', () => {
    expect(indonesiakan('Kunci GPT Image ditolak penyedia (Incorrect API key provided: sk-…abcd)')).toBe('Kunci GPT Image ditolak penyedia (kunci tidak dikenali penyedia)');
    expect(indonesiakan('Kuota / saldo / batas kecepatan penyedia tercapai (You exceeded your current quota, please check your plan and billing details)')).toBe('Kuota / saldo / batas kecepatan penyedia tercapai (saldo atau kuota habis)');
    expect(indonesiakan('beliapi gagal: Something odd happened with the upstream')).toBe('beliapi gagal');
    expect(indonesiakan('Penyedia AI gambar gagal (HTTP 500)')).toBe('Penyedia AI gambar gagal (HTTP 500)');
    expect(indonesiakan('Tidak bisa menghubungi penyedia AI gambar (TypeError)')).toBe('Tidak bisa menghubungi penyedia AI gambar (TypeError)');
    expect(indonesiakan('Dibatalkan')).toBe('Dibatalkan');
  });
});
