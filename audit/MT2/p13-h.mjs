// Putaran 13 (audit): lewat tampilan saja — buat gambar adegan variasi baru di langkah 5, langsung buang produknya di langkah 4.
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const s = await buka();
const { page, shot, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click();
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  await nav(1);
  await page.waitForTimeout(1200);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await nav(4);
  await page.waitForTimeout(1500);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Upload produk/ }).click()]);
  await fc.setFiles(path.join(SCRATCH, 'fix', 'a1.png'));
  await page.waitForTimeout(3000);
  let pr = (await api('GET', U)).body.proyek;
  const baru = pr.produk.find((p) => p.nama === 'a1');
  console.log('H produk baru', baru?.produk_id, baru?.jenis);
  await page.getByLabel(`Jenis ${baru.nama}`).selectOption('atasan');
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /Tambah kombinasi manual/ }).click();
  await page.getByLabel('Atasan', { exact: true }).selectOption(baru.produk_id);
  await page.getByLabel('Bawahan', { exact: true }).selectOption(pr.variasi[0].bawahan_id);
  await page.getByLabel('Lokasi variasi').selectOption(pr.variasi[0].lokasi_id);
  await page.getByRole('button', { name: 'Tambahkan' }).click();
  await page.waitForTimeout(2000);
  pr = (await api('GET', U)).body.proyek;
  console.log('H variasi', JSON.stringify(pr.variasi.map((v) => [v.variasi_id, v.atasan_id === baru.produk_id ? 'BARU' : 'lama', v.aktif])));
  const terpakai0 = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  await nav(5);
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Setuju, buat gambar/ }).click();
  await page.waitForTimeout(150);
  await nav(4);
  await page.waitForTimeout(250);
  let dialog = null;
  page.once('dialog', async (d) => {
    dialog = d.message();
    await d.accept();
  });
  const tb = page.getByRole('button', { name: `Buang ${baru.nama}` });
  console.log('H tombol Buang aktif saat gambar dibuat?', await tb.isEnabled());
  console.log('H status adegan saat klik', JSON.stringify((await api('GET', U)).body.proyek.adegan.filter((a) => !['v1', 'v2'].includes(a.variasi_id)).map((a) => [a.variasi_id, a.kunci, a.gambar.status])));
  await tb.click();
  await page.waitForTimeout(1500);
  console.log('H dialog:', dialog);
  await shot('p13-H-langkah4-buang-saat-gambar-dibuat');
  await page.waitForTimeout(6000);
  const akhir = (await api('GET', U)).body.proyek;
  console.log('H produk masih ada?', akhir.produk.some((p) => p.produk_id === baru.produk_id));
  console.log('H variasi sesudah', JSON.stringify(akhir.variasi.map((v) => [v.variasi_id, v.aktif, v.asal])));
  console.log('H adegan baru', JSON.stringify(akhir.adegan.filter((a) => !['v1', 'v2'].includes(a.variasi_id)).map((a) => [a.variasi_id, a.kunci, a.gambar.status])));
  console.log('H biaya', terpakai0, (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai);
  await shot('p13-H-langkah4-sesudah');
  const vid = akhir.variasi.find((v) => v.atasan_id === baru.produk_id)?.variasi_id;
  if (vid) {
    const nyala = akhir.variasi.map((v) => ({ variasi_id: v.variasi_id, karakter_id: v.karakter_id, atasan_id: v.atasan_id, bawahan_id: v.bawahan_id, lain_id: v.lain_id, lokasi_id: v.lokasi_id, aktif: v.aktif || v.variasi_id === vid }));
    console.log('H nyalakan lagi variasi itu', JSON.stringify(await api('POST', `${U}/variasi`, { variasi: nyala })).slice(0, 250));
  }
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
