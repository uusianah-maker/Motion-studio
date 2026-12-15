// Putaran 12 (audit): langkah 8 dengan potongan belum disetujui (tombol mati, kalimat jujur) dan kotak biaya Ulang sesudah server menolak karena batas harian.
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

  // A: satu potongan tiap variasi dikembalikan ke 'belum' -> langkah 8
  const pr = (await api('GET', U)).body.proyek;
  console.log('hasil', JSON.stringify(pr.hasil.map((h) => [h.variasi_id, h.status])));
  for (const v of ['v1', 'v2']) { const r = await api('POST', `${U}/qc/${v}/a1/putuskan`, { keputusan: 'belum' }); console.log('qc', v, r.status, JSON.stringify(r.body).slice(0, 160)); };
  await nav(8);
  const gb = page.getByRole('button', { name: /Gabung semua variasi/ });
  console.log('A tombol', await gb.innerText(), 'aktif?', await gb.isEnabled());
  console.log('A teks:\n', (await teks()).slice(0, 900));
  await shot('p12-A1-langkah8-belum-disetujui');

  // B: batas harian berubah sesudah biaya dihitung
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  const box = page.locator('[aria-label="Perkiraan biaya"]').last();
  console.log('B kotak sebelum:', (await box.innerText()).replace(/\n+/g, ' | '));
  const terpakai = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  console.log('B batas ->', (await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: terpakai, batas_permintaan: null })).status);
  await box.getByRole('button', { name: /Setuju/ }).click();
  await page.waitForTimeout(3000);
  console.log('B kotak sesudah:', (await box.innerText()).replace(/\n+/g, ' | '));
  const st = box.getByRole('button', { name: /Setuju/ });
  console.log('B setuju aktif?', (await st.count()) ? await st.isEnabled() : 'tidak ada');
  await shot('p12-B1-langkah7-ulang-ditolak-server', false);
  console.log('B keputusan', (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1').keputusan);
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: null });
  console.log('ERR', JSON.stringify(s.errors));
} finally {
  await s.browser.close();
}
