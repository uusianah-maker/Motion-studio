// Putaran 15 (audit): langkah 5, buat ulang satu adegan lalu lihat pesan saat adegan itu masih dibuat (kode mentah v2/a1?).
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
  await page.getByLabel('Variasi', { exact: true }).selectOption('v2');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Buat ulang adegan 1' }).click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: /Setuju, buat ulang/ }).click();
  await page.waitForTimeout(300);
  const b = page.getByRole('button', { name: 'Buat ulang adegan 1' });
  console.log('ulang lagi aktif?', (await b.count()) ? await b.isEnabled() : 'tidak ada');
  if ((await b.count()) && (await b.isEnabled())) {
    await b.click();
    await page.waitForTimeout(1200);
  }
  await shot('p15-G-langkah5-ulang-saat-dibuat', false);
  const t = await teks();
  console.log('teks:\n', t.slice(0, 1500));
  console.log('kode mentah di layar?', /\bv\d+\/a\d+\b/.test(t));
  await page.waitForTimeout(8000);
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
