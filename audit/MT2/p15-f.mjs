// Putaran 14 (perbaikan): Ulang potongan di langkah 7 — tombol Batalkan harus ada di langkah 7 sendiri dan potongan lama kembali.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1200));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await nav(7);
  const terpakai0 = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  await page.getByRole('button', { name: 'Ulang V2 potongan 1' }).click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: /Setuju, gerakkan ulang/ }).click();
  await page.waitForTimeout(800);
  const bt7 = page.getByRole('button', { name: /Batalkan/ });
  console.log('F langkah 7: jumlah tombol batal =', await bt7.count());
  await shot('p15-F-langkah7-ulang-ada-batal', false);
  if (await bt7.count()) await bt7.first().click();
  await page.waitForTimeout(6000);
  const q = (await api('GET', U)).body.proyek.potongan.find((x) => x.variasi_id === 'v2' && x.kunci === 'a1');
  console.log('F sesudah batal dari langkah 7', q.status, q.keputusan, q.alasan, 'biaya', terpakai0, (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai);
  await shot('p15-F-langkah7-sesudah-batal', false);
  await nav(6);
  const bt6 = page.getByRole('button', { name: 'Batalkan semua yang sedang berjalan' });
  console.log('F langkah 6: tombol batal =', await bt6.count());
  await shot('p15-F-langkah6');
  if (await bt6.count()) await bt6.click();
  await page.waitForTimeout(6000);
  const p = (await api('GET', U)).body.proyek.potongan.find((x) => x.variasi_id === 'v2' && x.kunci === 'a1');
  console.log('F sesudah batal', p.status, p.keputusan, p.alasan, 'biaya', terpakai0, (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai);
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
} finally {
  await s.browser.close();
}
