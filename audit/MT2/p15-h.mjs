// Putaran 15 (audit): langkah 4 dengan hasil sudah jadi — tambah kombinasi manual (duplikat), acak ulang campuran, apakah hasil lama tetap ada.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const ringkas = (p) => JSON.stringify({ variasi: p.variasi.map((v) => [v.variasi_id, v.aktif, v.lokasi_id.slice(-4), v.asal]), adegan: p.adegan.map((a) => [a.variasi_id, a.kunci, a.gambar.status, a.keputusan]), pot: p.potongan.map((x) => [x.variasi_id, x.kunci, x.status, x.keputusan]), hasil: p.hasil.map((h) => [h.variasi_id, h.status]), langkah: p.langkah });
  console.log('SEBELUM', ringkas((await api('GET', U)).body.proyek));
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await nav(4);
  const st = await page.evaluate(() => [...document.querySelectorAll('[aria-label^="Buang "], select[aria-label^="Jenis "]')].map((e) => [e.getAttribute('aria-label'), e.disabled, e.getAttribute('title')]));
  console.log('tombol [label, mati?, title]', JSON.stringify(st));
  await page.getByRole('button', { name: /Tambah kombinasi manual/ }).click();
  await page.waitForTimeout(500);
  await page.getByLabel('Atasan', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Bawahan', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Lokasi variasi').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Tambahkan' }).click();
  await page.waitForTimeout(2000);
  await shot('p15-H-langkah4-tambah-manual-duplikat');
  console.log('TEKS tambah:\n', (await teks()).slice(0, 2600));
  console.log('SESUDAH TAMBAH', ringkas((await api('GET', U)).body.proyek));
  const acak = page.getByRole('button', { name: /Acak ulang campuran/ });
  page.once('dialog', async (d) => { console.log('DIALOG:', d.message()); await d.accept(); });
  await acak.click();
  await page.waitForTimeout(2500);
  await shot('p15-H-langkah4-sesudah-acak');
  console.log('SESUDAH ACAK', ringkas((await api('GET', U)).body.proyek));
  await nav(8);
  await shot('p15-H-langkah8-sesudah-acak');
  console.log('LANGKAH8:\n', (await teks()).slice(0, 1200));
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
