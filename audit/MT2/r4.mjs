// Putaran 4: Batalkan di langkah 3 (Lokasi) bukan kegagalan: lokasi baru yang dibatalkan hilang lagi, tanpa tulisan "Dibatalkan".
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api } = s;
try {
  const pid = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const brandId = (await api('GET', '/api/brands')).body.brands[0].brand_id;
  await page.locator('.mt2Nav button').nth(0).click();
  await page.waitForTimeout(800);
  await page.locator('select').first().selectOption(pid);
  await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(2).click();
  await page.waitForTimeout(1500);
  const ghosts = page.locator('.mt2Ghost');
  for (const i of [0, 1, 2]) await ghosts.nth(i).click();
  await page.getByRole('button', { name: /Siapkan 3 lokasi terpilih/ }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /Setuju, buat lokasi/ }).click();
  await page.waitForTimeout(500);
  await shot('r4-l-sedang-dibuat');
  await page.getByRole('button', { name: /Batalkan/ }).first().click();
  await page.waitForTimeout(3500);
  await shot('r4-l-sesudah-batal');
  const p = (await api('GET', `/api/mt2/brand/${brandId}/lokasi`)).body.pustaka;
  console.log('LOKASI SESUDAH BATAL:', JSON.stringify(p.lokasi.map((l) => ({ nama: l.nama, status: l.gambar.status, alasan: l.gambar.alasan }))));
  console.log('TEKS:', (await page.evaluate(() => document.querySelector('.mt2Main')?.innerText ?? '')).match(/Dibatalkan|terhenti|gagal/gi));
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !/favicon/.test(e))));
} finally {
  await s.browser.close();
}
