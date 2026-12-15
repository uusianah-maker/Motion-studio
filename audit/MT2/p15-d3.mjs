// Step 1 (seeded scenes) + step 2 character through the UI with the fake engine.
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const FIX = path.join(SCRATCH, 'fix');
const s = await buka();
const { page, shot, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(900));
const unggah = async (tombol, file) => {
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), tombol.click()]);
  await fc.setFiles(file);
  await page.waitForTimeout(1500);
};
const setujui = async (label, tunggu = 25000) => {
  const b = page.getByRole('button', { name: new RegExp(label) });
  await b.waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);
  await b.click();
  await page.waitForTimeout(tunggu);
};
try {
  // select project in step 1
  await nav(1);
  const sel = page.locator('select').first();
  console.log('SELECT options', await sel.evaluate((e) => [...e.options].map((o) => o.textContent + '=' + o.value)).catch((e) => String(e)));
  const opts = await sel.evaluate((e) => [...e.options].map((o) => o.value));
  const pid = opts.find((v) => v.startsWith('mt2-'));
  if (pid) await sel.selectOption(pid);
  await page.waitForTimeout(2500);
  await shot('p15-05-langkah1-adegan');
  console.log('STEP1:\n', await teks());

  // step 2
  await nav(2);
  await shot('p15-06-langkah2-awal');
  await page.getByRole('option', { name: /Karakter baru/ }).click();
  await page.getByLabel('Nama karakter').fill('Sinta');
  await page.getByText('Talent ini sudah setuju').click();
  await page.getByRole('button', { name: 'Buat karakter' }).click();
  await page.waitForTimeout(1500);
  await unggah(page.getByRole('button', { name: /Unggah foto muka/ }), path.join(FIX, 'muka.png'));
  await page.getByRole('button', { name: /Buat muka \d+ sudut/ }).click();
  await page.waitForTimeout(1500);
  await shot('p15-07-langkah2-perkiraan-muka');
  console.log('PERKIRAAN MUKA:', await page.locator('.mt2Confirm').innerText());
  await setujui('Setuju, buat muka', 15000);
  await shot('p15-08-langkah2-muka-proses');
  await page.waitForTimeout(15000);
  await shot('p15-09-langkah2-muka-siap');
  console.log('STEP2 after muka:\n', await teks());
  await page.getByRole('button', { name: /Buat badan 360/ }).click();
  await page.waitForTimeout(1500);
  console.log('PERKIRAAN BADAN:', await page.locator('.mt2Confirm').innerText());
  await setujui('Setuju, buat badan', 30000);
  await shot('p15-10-langkah2-badan-siap');
  console.log('STEP2 after badan:\n', await teks());
  console.log('ERR', s.errors);
} finally {
  await s.browser.close();
}
