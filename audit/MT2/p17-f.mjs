// Putaran 16: Batalkan di kotak "Membuat ulang potongan" (langkah 7) vs pembuatan pertama di langkah 6.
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
  // langkah 4: produk ketiga + kombinasi manual -> V3
  await nav(4);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Upload produk/ }).click()]);
  await fc.setFiles(path.join(FIX, 'muka.png'));
  await page.waitForTimeout(3000);
  const jenis = page.locator('select[aria-label^="Jenis "]');
  await jenis.nth((await jenis.count()) - 1).selectOption('atasan');
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /Tambah kombinasi manual/ }).click();
  const atas = page.getByLabel('Atasan', { exact: true });
  const opts = await atas.evaluate((e) => [...e.options].map((o) => o.value).filter(Boolean));
  await atas.selectOption(opts[opts.length - 1]);
  await page.getByLabel('Bawahan', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Lokasi variasi').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Tambahkan' }).click();
  await page.waitForTimeout(2000);
  await shot('p17-F1-langkah4-v3');
  console.log('variasi', JSON.stringify((await api('GET', U)).body.proyek.variasi.map((v) => [v.variasi_id, v.aktif])));
  // langkah 5: gambar V3
  await nav(5);
  await page.waitForTimeout(2000);
  const sb = page.getByRole('button', { name: /Setuju, buat gambar/ });
  console.log('F setuju gambar ada?', await sb.count());
  if (await sb.count()) await sb.first().click();
  await page.waitForTimeout(15000);
  await page.getByLabel('Variasi', { exact: true }).selectOption('v3');
  await page.waitForTimeout(800);
  const ss = page.getByRole('button', { name: /Setujui semua yang siap/ });
  if (await ss.count()) await ss.click();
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
  await shot('p17-F2-langkah7-kotak-ulang', false);
  const bt = kotak.getByRole('button', { name: 'Batalkan semua yang sedang berjalan' });
  if (await bt.count()) await bt.click();
  await page.waitForTimeout(6000);
  const pr = (await api('GET', U)).body.proyek;
  console.log('F potongan sesudah batal', JSON.stringify(pr.potongan.map((p) => [p.variasi_id, p.kunci, p.status, p.versi, p.alasan])));
  console.log('F tugas sesudah', JSON.stringify(pr.tugas.filter((t) => t.jenis === 'gerak').map((t) => `${t.sasaran}:${t.state}`)));
  await shot('p17-F3-langkah7-sesudah-batal', false);
  await nav(6);
  await shot('p17-F4-langkah6-sesudah-batal-dari-7');
  console.log('F6 sesudah:\n', (await teks()).slice(0, 1200));
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
