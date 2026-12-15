// Putaran 9 (audit): tombol hapus lokasi yang sudah dilepas centangnya, sesudah halaman dimuat ulang.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(3);
  const hapus = page.getByRole('button', { name: 'Hapus Lokasi uji p9' });
  console.log('sesudah muat ulang: tombol hapus aktif?', await hapus.isEnabled(), await hapus.getAttribute('title'));
  await shot('p9-F2-lokasi-sesudah-muat-ulang', false);
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
} catch (e) {
  console.log('GALAT', String(e).slice(0, 600));
} finally {
  await s.browser.close();
}
