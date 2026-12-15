// Putaran 9 (perbaikan): lepas centang lokasi, tombol hapusnya harus langsung aktif tanpa muat ulang halaman.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(3);
  if ((await page.locator('[data-lokasi] .mt2LocBtn[aria-pressed="true"]').count()) === 0) { await page.locator('[data-lokasi] .mt2LocBtn').first().click(); await page.waitForTimeout(2000); }
  const reqs = [];
  page.on('request', (r) => reqs.push(`${r.method()} ${r.url().replace(/^http:\/\/[^/]+/, '')}`));
  const pakai = page.locator('[data-lokasi] .mt2LocBtn[aria-pressed="true"]').first();
  const kartu = page.locator('[data-lokasi]').filter({ has: pakai }).first();
  const nama = (await pakai.getAttribute('aria-label')).replace('Pakai lokasi ', '');
  const hapus = page.getByRole('button', { name: `Hapus ${nama}` });
  console.log('lokasi', nama, 'hapus aktif sebelum?', await hapus.isEnabled());
  reqs.length = 0;
  await pakai.click();
  await page.waitForTimeout(2500);
  console.log('permintaan sesudah klik:', reqs.filter((x) => !x.includes('/video') && !x.includes('/gambar')).join(' | '));
  console.log('sesudah lepas centang: hapus aktif?', await hapus.isEnabled(), await hapus.getAttribute('title'));
  await shot('p9fix-lokasi-lepas-centang', false);
  await pakai.click();
  await page.waitForTimeout(2500);
  console.log('dicentang lagi: hapus aktif?', await hapus.isEnabled());
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
  void kartu;
} catch (e) {
  console.log('GALAT', String(e).slice(0, 600));
} finally {
  await s.browser.close();
}
