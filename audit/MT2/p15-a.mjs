// Putaran 14 (perbaikan): V3 gambar jadi belum disetujui -> langkah 6/7/8 + menu; produk yang hasilnya jadi -> Buang/jenis mati; Ulang di langkah 7 punya Batalkan.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  console.log('MENU:\n', await page.evaluate(() => document.querySelector('.mt2Nav')?.innerText));
  await nav(6);
  console.log('LANGKAH6:\n', (await teks()).slice(0, 900));
  await shot('p15-langkah6-v3-menunggu');
  await nav(7);
  await nav(8);
  console.log('LANGKAH8:\n', (await teks()).slice(0, 700));
  await shot('p15-langkah8');
  await nav(4);
  const st = await page.evaluate(() => [...document.querySelectorAll('[aria-label^="Buang "], select[aria-label^="Jenis "]')].map((e) => [e.getAttribute('aria-label'), e.disabled]));
  console.log('LANGKAH4 tombol [label, mati?]:', JSON.stringify(st));
  await shot('p15-langkah4-produk-jadi');
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
} finally {
  await s.browser.close();
}
