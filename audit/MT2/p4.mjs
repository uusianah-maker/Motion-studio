// Putaran 2: langkah 3 (lokasi) lalu semua langkah: tidak ada kotak galat merah setelah Setuju; HP 375px tanpa geser ke samping.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1200));
const merah = async (nama) => console.log(`KOTAK MERAH ${nama}:`, JSON.stringify(await page.locator('.notice.err').allInnerTexts()));
try {
  await nav(1);
  const sel = page.locator('select').first();
  const pid = (await sel.evaluate((e) => [...e.options].map((o) => o.value))).find((v) => v.startsWith('mt2-'));
  await sel.selectOption(pid);
  await page.waitForTimeout(2000);
  await nav(3);
  const ghosts = page.locator('.mt2Ghost');
  await ghosts.nth(2).click();
  await page.getByRole('button', { name: /Siapkan 1 lokasi terpilih/ }).click();
  await page.waitForTimeout(1500);
  console.log('PERKIRAAN LOKASI:', await page.locator('.mt2Confirm').innerText());
  await page.getByRole('button', { name: /Setuju, buat lokasi/ }).click();
  await page.waitForTimeout(1500);
  await shot('p4-langkah3-sesudah-setuju');
  await merah('langkah 3 tepat sesudah Setuju');
  await page.waitForTimeout(12000);
  await merah('langkah 3 sesudah selesai');
  for (const n of [5, 6]) {
    await nav(n);
    await page.waitForTimeout(1500);
    await shot(`p4-langkah${n}`);
    await merah(`langkah ${n}`);
    console.log(`LANGKAH ${n} kotak biaya:`, JSON.stringify(await page.locator('.mt2Confirm').allInnerTexts()));
  }
  await page.setViewportSize({ width: 375, height: 812 });
  for (const n of [2, 3, 5, 6]) {
    await nav(n);
    await page.waitForTimeout(800);
    console.log(`HP langkah ${n}`, JSON.stringify(await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])));
  }
  await shot('p4-hp-375-langkah6');
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !/favicon/.test(e)), null, 1));
} finally {
  await s.browser.close();
}
