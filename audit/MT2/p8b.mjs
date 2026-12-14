// Putaran 7: Setuju di kotak Ulang langkah 7 mencatat "ulang" lalu menggerakkan ulang (penyedia palsu).
import { buka } from './lib.mjs';
const s = await buka();
const { page, shot, api } = s;
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const ambil = async () => (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a2');
  await api('POST', `${U}/qc/v1/a2/putuskan`, { keputusan: 'setuju' });
  await page.locator('.mt2Nav button').nth(0).click(); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(6).click(); await page.waitForTimeout(2500);
  const a = await ambil(); console.log('sebelum', a.keputusan, 'versi', a.versi);
  await page.getByRole('button', { name: 'Ulang V1 potongan 2' }).click(); await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Setuju, gerakkan ulang' }).click(); await page.waitForTimeout(1500);
  const b = await ambil(); console.log('sesudah klik', b.keputusan, b.status, 'versi', b.versi);
  await shot('p8-langkah7-sesudah-setuju-ulang', false);
  await page.waitForTimeout(12000);
  const c = await ambil(); console.log('akhir', c.keputusan, c.status, 'versi', c.versi);
  console.log('ERR', s.errors);
} catch (e) { console.log('GALAT', String(e).slice(0, 400)); } finally { await s.browser?.close?.(); process.exit(0); }
