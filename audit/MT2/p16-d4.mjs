// Step 3 locations + step 4 products, music, duration, variations.
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const FIX = path.join(SCRATCH, 'fix');
const s = await buka();
const { page, shot, teks, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1200));
const unggah = async (tombol, file) => {
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), tombol.click()]);
  await fc.setFiles(file);
  await page.waitForTimeout(2500);
};
try {
  await nav(1);
  const sel = page.locator('select').first();
  const pid = (await sel.evaluate((e) => [...e.options].map((o) => o.value))).find((v) => v.startsWith('mt2-'));
  await sel.selectOption(pid);
  await page.waitForTimeout(2000);

  // step 3
  await nav(3);
  await shot('p16-11-langkah3-awal');
  const ghosts = page.locator('.mt2Ghost');
  console.log('ghost count', await ghosts.count());
  await ghosts.nth(0).click();
  await ghosts.nth(1).click();
  await page.getByRole('button', { name: /Siapkan 2 lokasi terpilih/ }).click();
  await page.waitForTimeout(1500);
  console.log('PERKIRAAN LOKASI:', await page.locator('.mt2Confirm').innerText());
  await shot('p16-12-langkah3-perkiraan');
  await page.getByRole('button', { name: /Setuju, buat lokasi/ }).click();
  await page.waitForTimeout(12000);
  await page.locator('.mt2LocBtn').nth(0).click();
  await page.waitForTimeout(1200);
  await page.locator('.mt2LocBtn').nth(1).click();
  await page.waitForTimeout(1500);
  await shot('p16-13-langkah3-lokasi-dipilih');
  console.log('STEP3:\n', await teks());

  // step 4
  await nav(4);
  await shot('p16-14-langkah4-awal');
  await unggah(page.getByRole('button', { name: /Upload produk/ }), path.join(FIX, 'atasan.png'));
  await unggah(page.getByRole('button', { name: /Upload produk/ }), path.join(FIX, 'bawahan.png'));
  console.log('PRODUK:\n', await teks());
  // make sure one is atasan and one bawahan (manual override if the engine guessed wrong)
  const jenis = page.locator('select[aria-label^="Jenis "]');
  console.log('jenis tebakan', await jenis.evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${e.value}`)));
  if ((await jenis.count()) >= 2) {
    await jenis.nth(0).selectOption('atasan');
    await page.waitForTimeout(1000);
    await jenis.nth(1).selectOption('bawahan');
    await page.waitForTimeout(1000);
  }
  await page.getByLabel('Jumlah variasi').selectOption('2');
  await page.getByRole('button', { name: /Susun variasi|Acak ulang/ }).click();
  await page.waitForTimeout(2500);
  await shot('p16-15-langkah4-variasi');
  console.log('STEP4:\n', await teks());
  const v = await api('GET', `/api/mt2/proyek/${pid}`);
  console.log('variasi', JSON.stringify(v.body.proyek.variasi));
  console.log('ERR', s.errors);
} finally {
  await s.browser.close();
}
