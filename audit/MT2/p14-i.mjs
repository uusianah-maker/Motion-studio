// Putaran 14 (audit): halaman baru — langkah 5 menampilkan variasi baru (V3)? Langkah 4 tombol Buang produk V3 sesudah selesai.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await nav(5);
  console.log('I opsi variasi langkah5', await page.getByLabel('Variasi', { exact: true }).evaluate((e) => [...e.options].map((o) => o.textContent)).catch((e) => String(e).slice(0, 100)));
  await shot('p14-I-langkah5');
  await nav(6);
  console.log('I langkah6:\n', (await teks()).slice(0, 700));
  await shot('p14-I-langkah6');
  await nav(8);
  console.log('I langkah8:\n', (await teks()).slice(0, 600));
  await shot('p14-I-langkah8');
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
} finally {
  await s.browser.close();
}
