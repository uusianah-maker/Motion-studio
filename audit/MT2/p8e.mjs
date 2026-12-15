// Putaran 8 (audit): kotak Ulang sudah terbuka, lalu Ulang potongan lain ditekan: apakah kotaknya digulir ke layar lagi?
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
const kotak = () => page.evaluate(() => { const e = document.querySelector('[aria-label="Perkiraan biaya"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), inner: window.innerHeight, judul: e.innerText.split('\n')[0] }; });
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V2 potongan 2' }).click();
  await page.waitForTimeout(2500);
  console.log('pertama', JSON.stringify(await kotak()));
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  console.log('kedua', JSON.stringify(await kotak()));
  await shot('p8-G1-ulang-kedua-kotak-tidak-terlihat', false);
  console.log('ERR', JSON.stringify(s.errors));
} catch (e) {
  console.log('GALAT', String(e).slice(0, 400));
} finally {
  await s.browser.close();
}
