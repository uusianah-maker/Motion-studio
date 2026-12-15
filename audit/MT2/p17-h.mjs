// Putaran 17 (audit): langkah 5 "Ganti" saat gambar sedang dibuat ulang (pesan yang tampil), lalu langkah 7 ulang -> batal
// sambil melihat isi kotak "Membuat ulang potongan".
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const FIX = path.join(SCRATCH, 'fix');
const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);

  // H1: langkah 5, buat ulang V2 adegan 1, lalu langsung "Ganti" dengan file sendiri selagi dibuat
  await nav(5);
  await page.getByLabel('Variasi', { exact: true }).selectOption('v2');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Buat ulang adegan 1' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Setuju, buat ulang/ }).click();
  await page.waitForTimeout(150);
  const gt = page.getByRole('button', { name: 'Ganti gambar adegan 1 dengan file sendiri' });
  console.log('H1 tombol Ganti aktif saat dibuat?', await gt.isEnabled());
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), gt.click()]);
  await fc.setFiles(path.join(FIX, 'muka.png'));
  await page.waitForTimeout(600);
  await shot('p17-H1-langkah5-ganti-saat-dibuat', false);
  const tH = await page.evaluate(() => document.body.innerText);
  console.log('H1 teks kode mentah v2/a1 di layar?', /v2\/a1/.test(tH));
  console.log('H1 cuplikan:', (tH.match(/.{0,80}sedang dibuat.{0,80}/g) ?? []).join(' || '));
  await page.waitForTimeout(6000);

  // H2: langkah 7, ulang V1 potongan 1 lalu batalkan dari kotak; cek klip lama
  await nav(7);
  const sebelum = (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1');
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Setuju, gerakkan ulang/ }).click();
  await page.waitForTimeout(400);
  const kotak = page.getByRole('status', { name: 'Membuat ulang potongan' });
  console.log('H2 kotak:', (await kotak.count()) ? (await kotak.innerText()).replace(/\n+/g, ' | ') : 'tidak ada');
  await shot('p17-H2-langkah7-ulang-berjalan', false);
  const bt = kotak.getByRole('button', { name: 'Batalkan semua yang sedang berjalan' });
  if (await bt.count()) await bt.click();
  await page.waitForTimeout(5000);
  const sesudah = (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1');
  console.log('H2 sebelum', JSON.stringify([sebelum.status, sebelum.versi, sebelum.keputusan]), 'sesudah', JSON.stringify([sesudah.status, sesudah.versi, sesudah.keputusan, sesudah.alasan]));
  await shot('p17-H3-langkah7-sesudah-batal');
  console.log('H3 teks:', (await teks()).slice(0, 600));
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
