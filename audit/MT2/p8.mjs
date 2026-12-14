// Putaran 7 (perbaikan): tombol Ulang di langkah 7 — kotak biaya terlihat, batal tidak mengubah keputusan, pesan bahasa sehari-hari.
import { buka } from './lib.mjs';
const s = await buka();
const { page, shot, api } = s;
const kotak = () => page.evaluate(() => { const e = document.querySelector('[aria-label="Perkiraan biaya"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), inner: window.innerHeight, terlihat: r.top >= 0 && r.bottom <= window.innerHeight, teks: e.innerText.replace(/\n+/g, ' | ') }; });
const keputusan = async (U, v, k) => (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === v && p.kunci === k)?.keputusan;
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  await page.locator('.mt2Nav button').nth(0).click();
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await api('POST', `${U}/qc/v1/a2/putuskan`, { keputusan: 'setuju' });
  await page.reload(); await page.waitForTimeout(1500);
  await page.evaluate(() => (window.location.hash = '#/transfer')); await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(0).click(); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1200);
  await page.locator('.mt2Nav button').nth(6).click(); await page.waitForTimeout(2500);
  console.log('A sebelum', await keputusan(U, 'v1', 'a2'));
  await page.getByRole('button', { name: 'Ulang V1 potongan 2' }).click();
  await page.waitForTimeout(2500);
  console.log('A kotak', JSON.stringify(await kotak()));
  await shot('p8-langkah7-kotak-terlihat', false);
  await page.getByRole('button', { name: 'Tutup' }).first().click();
  await page.waitForTimeout(1500);
  console.log('A sesudah tutup', await keputusan(U, 'v1', 'a2'), 'kotak', JSON.stringify(await kotak()));
  // gambar adegan belum disetujui
  await api('POST', `${U}/adegan/v1/a1/putuskan`, { keputusan: 'belum' });
  await page.reload(); await page.waitForTimeout(1500);
  await page.evaluate(() => (window.location.hash = '#/transfer')); await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(0).click(); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1200);
  await page.locator('.mt2Nav button').nth(6).click(); await page.waitForTimeout(2500);
  const sebelum = await keputusan(U, 'v1', 'a1');
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  console.log('B kotak', JSON.stringify(await kotak()));
  await shot('p8-langkah7-gambar-belum-disetujui', false);
  console.log('B keputusan sebelum/sesudah', sebelum, await keputusan(U, 'v1', 'a1'));
  await api('POST', `${U}/adegan/v1/a1/putuskan`, { keputusan: 'setuju' });
  console.log('ERR', s.errors);
} catch (e) { console.log('GALAT', String(e).slice(0, 400)); } finally { await s.browser?.close?.(); process.exit(0); }
