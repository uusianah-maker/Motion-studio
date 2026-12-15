// Putaran 2: langkah 2 lewat tampilan; tidak boleh ada kotak galat merah setelah Setuju, dan tombol ↻ ⬆ tidak menutupi label sudut.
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
  await shot('p3-langkah1');
  console.log('STEP1:\n', await teks());

  // step 2
  await nav(2);
  await shot('p3-langkah2-awal');
  await page.getByRole('option', { name: /Karakter baru/ }).click();
  await page.getByLabel('Nama karakter').fill('Sinta');
  await page.getByText('Talent ini sudah setuju').click();
  await page.getByRole('button', { name: 'Buat karakter' }).click();
  await page.waitForTimeout(1500);
  await unggah(page.getByRole('button', { name: /Unggah foto muka/ }), path.join(FIX, 'muka.png'));
  await page.getByRole('button', { name: /Buat muka \d+ sudut/ }).click();
  await page.waitForTimeout(1500);
  await shot('p3-langkah2-perkiraan-muka');
  console.log('PERKIRAAN MUKA:', await page.locator('.mt2Confirm').innerText());
  await setujui('Setuju, buat muka', 15000);
  await shot('p3-langkah2-muka-proses');
  await page.waitForTimeout(15000);
  await shot('p3-langkah2-muka-siap');
  const merah = await page.locator('.notice.err').allInnerTexts();
  console.log('KOTAK MERAH setelah Setuju muka:', JSON.stringify(merah));
  const tumpang = await page.evaluate(() => [...document.querySelectorAll('.mt2Faces .mt2Tile')].map((t) => {
    const a = t.querySelector('.mt2Re')?.getBoundingClientRect();
    const c = t.querySelector('.mt2Cap')?.getBoundingClientRect();
    return a && c ? !(a.bottom <= c.top || a.top >= c.bottom || a.right <= c.left || a.left >= c.right) : null;
  }));
  console.log('TOMBOL MENUTUPI LABEL per kartu:', JSON.stringify(tumpang));
  console.log('STEP2 after muka:\n', await teks());
  await page.getByRole('button', { name: /Buat badan 360/ }).click();
  await page.waitForTimeout(1500);
  console.log('PERKIRAAN BADAN:', await page.locator('.mt2Confirm').innerText());
  await setujui('Setuju, buat badan', 30000);
  await shot('p3-langkah2-badan-siap');
  console.log('KOTAK MERAH setelah Setuju badan:', JSON.stringify(await page.locator('.notice.err').allInnerTexts()));
  console.log('CATATAN TENANG:', JSON.stringify(await page.locator('.mt2Confirm .mt2Meta').allInnerTexts()));
  console.log('STEP2 after badan:\n', await teks());
  console.log('ERR', s.errors);
} finally {
  await s.browser.close();
}
