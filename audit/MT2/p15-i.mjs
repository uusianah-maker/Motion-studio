// Putaran 15 (audit): dua gambar V1 dibuat ulang (belum disetujui) + satu gambar V2 belum disetujui -> kalimat langkah 8 dan langkah 6.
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
  await nav(5);
  await page.getByLabel('Variasi', { exact: true }).selectOption('v1');
  await page.waitForTimeout(800);
  for (const n of [1, 2]) {
    await page.getByRole('button', { name: `Buat ulang adegan ${n}` }).click();
    await page.waitForTimeout(2000);
    await page.getByRole('button', { name: /Setuju, buat ulang/ }).click();
    await page.waitForTimeout(9000);
  }
  const p = (await api('GET', U)).body.proyek;
  console.log('adegan', JSON.stringify(p.adegan.map((a) => [a.variasi_id, a.kunci, a.gambar.status, a.keputusan])));
  await nav(6);
  await shot('p15-I-langkah6');
  console.log('LANGKAH6:\n', (await teks()).slice(0, 1200));
  await nav(8);
  await shot('p15-I-langkah8-kalimat-hitungan');
  console.log('LANGKAH8:\n', (await teks()).slice(0, 900));
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
} finally {
  await s.browser.close();
}
