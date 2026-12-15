// Putaran 16 (perbaikan): ulangi p16-f dari langkah 6 sesudah perbaikan hanya_ulang. Batalkan di kotak "Membuat ulang potongan" (langkah 7) vs pembuatan pertama di langkah 6.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;

  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  // langkah 6: gerakkan V3 untuk pertama kali
  await nav(6);
  await page.waitForTimeout(2500);
  console.log('F6 sebelum:\n', (await teks()).slice(0, 800));
  await page.getByRole('button', { name: /Setuju, gerakkan/ }).click();
  await page.waitForTimeout(300);
  // langsung ke langkah 7, ulang V1 potongan 2
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V1 potongan 2' }).click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: /Setuju, gerakkan ulang/ }).click();
  await page.waitForTimeout(500);
  const tg = (await api('GET', `/api/mt2/tugas?project_id=${P}`)).body.tugas.filter((t) => t.jenis === 'gerak').map((t) => `${t.sasaran}:${t.state}`);
  console.log('F tugas gerak sebelum batal', JSON.stringify(tg));
  const kotak = page.getByRole('status', { name: 'Membuat ulang potongan' });
  console.log('F kotak ulang:', (await kotak.count()) ? (await kotak.innerText()).replace(/\n+/g, ' | ') : 'tidak ada');
  await shot('p16-G2-langkah7-kotak-ulang', false);
  const bt = kotak.getByRole('button', { name: 'Batalkan semua yang sedang berjalan' });
  if (await bt.count()) await bt.click();
  await page.waitForTimeout(6000);
  const pr = (await api('GET', U)).body.proyek;
  console.log('F potongan sesudah batal', JSON.stringify(pr.potongan.map((p) => [p.variasi_id, p.kunci, p.status, p.versi, p.alasan])));
  console.log('F tugas sesudah', JSON.stringify(pr.tugas.filter((t) => t.jenis === 'gerak').map((t) => `${t.sasaran}:${t.state}`)));
  await shot('p16-G3-langkah7-sesudah-batal', false);
  await nav(6);
  await shot('p16-G4-langkah6-sesudah-batal-dari-7');
  console.log('F6 sesudah:\n', (await teks()).slice(0, 1200));
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
