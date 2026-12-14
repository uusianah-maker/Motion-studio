// Putaran 9 (audit): Ulang pada potongan yang belum diputuskan, lalu server menolak (batas harian terlampaui
// sesudah kotak biaya dihitung). Apakah keputusan "ulang" tertinggal dan langkah 6 jadi menawarkan pembuatan ulang?
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const ambil = async (v, k) => (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === v && p.kunci === k);
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(7);
  // Ganti manual V1 potongan 1 -> potongan baru, keputusan "belum"
  const fc = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Ganti video V1 potongan 1 dengan file sendiri' }).click();
  (await fc).setFiles(path.join(SCRATCH, 'fix', 'klip.mp4'));
  await page.waitForTimeout(6000);
  const k0 = await ambil('v1', 'a1');
  console.log('sesudah ganti manual', k0.keputusan, k0.status, 'versi', k0.versi, k0.sumber);
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  const box = page.locator('[aria-label="Perkiraan biaya"]').last();
  console.log('kotak:', (await box.innerText()).replace(/\n+/g, ' | '));
  // pemakaian lain hari ini membuat batas terlampaui sebelum Setuju ditekan
  const terpakai = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  console.log('batas', (await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: terpakai + 1000, batas_permintaan: null })).status);
  await box.getByRole('button', { name: /Setuju, gerakkan ulang/ }).click();
  await page.waitForTimeout(3000);
  const k1 = await ambil('v1', 'a1');
  console.log('sesudah ditolak', k1.keputusan, k1.status, 'versi', k1.versi);
  console.log('kotak sesudah:', (await box.innerText().catch(() => '(tutup)')).replace(/\n+/g, ' | '));
  await shot('p9-I1-langkah7-ulang-ditolak-server', false);
  console.log('kartu v1/a1:\n', await page.locator('[data-potongan="v1/a1"]').innerText().catch(() => '?'));
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: null });
  await nav(6);
  await page.waitForTimeout(2500);
  console.log('langkah6:\n', (await teks()).slice(0, 900));
  await shot('p9-I2-langkah6-menawarkan-ulang');
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
} catch (e) {
  console.log('GALAT', String(e).slice(0, 600));
  await shot('p9-galat-p9d', false).catch(() => undefined);
} finally {
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: null }).catch(() => undefined);
  await s.browser.close();
}
