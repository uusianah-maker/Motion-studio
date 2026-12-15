// Putaran 5: kalimat langkah 6 saat semua selesai; hasil gabung usang bila potongan ditolak (Ulang) sesudah digabung.
import { buka } from './lib.mjs';
const s = await buka();
const { page, shot, api, teks } = s;
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  await page.locator('.mt2Nav button').nth(0).click();
  await page.waitForTimeout(800);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(5).click();
  await page.waitForTimeout(2500);
  await shot('p5r5-langkah6-selesai');
  console.log('L6:', (await teks()).includes('Semua potongan sudah selesai'), (await teks()).includes('Tidak ada gambar adegan yang disetujui'));
  const g = await api('POST', `${U}/gabung`, {});
  console.log('gabung', g.status);
  await page.waitForTimeout(12000);
  console.log('langkah1', JSON.stringify((await api('GET', U)).body.proyek.langkah));
  const pot = (await api('GET', U)).body.proyek.potongan[0];
  console.log('ulang', (await api('POST', `${U}/qc/${pot.variasi_id}/${pot.kunci}/putuskan`, { keputusan: 'ulang' })).status);
  const v = (await api('GET', U)).body.proyek;
  console.log('langkah2', JSON.stringify(v.langkah));
  await page.reload();
  await page.waitForTimeout(1500);
  await page.evaluate(() => (window.location.hash = '#/transfer'));
  await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(0).click();
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(7).click();
  await page.waitForTimeout(2500);
  await shot('p5r5-langkah8-usang');
  const t = await teks();
  console.log('L8 peringatan:', t.includes('ditolak sesudah') || t.includes('diganti, diulang, atau ditolak'), t.includes('perlu digabung ulang'));
  console.log('ERR', s.errors);
} finally { await s.browser?.close?.(); process.exit(0); }
