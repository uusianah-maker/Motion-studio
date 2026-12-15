// Putaran 8 (audit): Ulang di langkah 7 lalu Batalkan, dan Ulang lalu gagal (server8.mjs: /gerak?gagal=1&lambat=ms).
import { buka, ctl } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
const kotak = () => page.evaluate(() => { const e = document.querySelector('[aria-label="Perkiraan biaya"]:not(.x)'); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), inner: window.innerHeight, teks: e.innerText.replace(/\n+/g, ' | ') }; });
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const ambil = async (v, k) => (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === v && p.kunci === k);
  const gabung = async () => (await api('GET', U)).body.proyek;
  for (const [v, k] of [['v1', 'a1'], ['v1', 'a2'], ['v2', 'a1'], ['v2', 'a2']]) await api('POST', `${U}/qc/${v}/${k}/putuskan`, { keputusan: 'setuju' });
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);

  // ---------- A: ulang -> batal
  await ctl('/gerak?lambat=25000');
  await nav(7);
  const a0 = await ambil('v1', 'a2');
  console.log('A sebelum', a0.keputusan, a0.status, 'versi', a0.versi);
  await page.getByRole('button', { name: 'Ulang V1 potongan 2' }).click();
  await page.waitForTimeout(2500);
  console.log('A kotak', JSON.stringify(await kotak()));
  await page.getByRole('button', { name: 'Setuju, gerakkan ulang' }).click();
  await page.waitForTimeout(3000);
  const a1 = await ambil('v1', 'a2');
  console.log('A sesudah setuju', a1.keputusan, a1.status, 'versi', a1.versi);
  await shot('p8-A1-langkah7-sedang-ulang', false);
  console.log('A langkah7 teks:\n', (await teks()).slice(0, 1500));
  await nav(6);
  await shot('p8-A2-langkah6-sedang-ulang');
  console.log('A langkah6 teks:\n', (await teks()).slice(0, 1200));
  const batal = page.getByRole('button', { name: /Batalkan/ }).first();
  console.log('A tombol batal ada?', await batal.count());
  if (await batal.count()) await batal.click();
  await page.waitForTimeout(4000);
  const a2 = await ambil('v1', 'a2');
  console.log('A sesudah batal', a2.keputusan, a2.status, 'versi', a2.versi, 'alasan', a2.alasan);
  await shot('p8-A3-langkah6-sesudah-batal');
  console.log('A langkah6 sesudah batal:\n', (await teks()).slice(0, 1200));
  await nav(7);
  await shot('p8-A4-langkah7-sesudah-batal');
  const kartu = await page.locator('[data-potongan="v1/a2"]').innerText().catch(() => '?');
  console.log('A kartu v1/a2:\n', kartu);
  await nav(8);
  await shot('p8-A5-langkah8-sesudah-batal');
  console.log('A langkah8:\n', (await teks()).slice(0, 1200));
  const pr = await gabung();
  console.log('A gabung', JSON.stringify(pr.gabung ?? pr.hasil ?? null).slice(0, 600));

  // ---------- B: ulang -> gagal
  await ctl('/gerak?gagal=1&lambat=1000');
  await api('POST', `${U}/qc/v2/a1/putuskan`, { keputusan: 'setuju' });
  await page.reload(); await page.waitForTimeout(1500);
  await page.evaluate(() => (window.location.hash = '#/transfer')); await page.waitForTimeout(1500);
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(7);
  const b0 = await ambil('v2', 'a1');
  console.log('B sebelum', b0.keputusan, b0.status, 'versi', b0.versi);
  await page.getByRole('button', { name: 'Ulang V2 potongan 1' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Setuju, gerakkan ulang' }).click();
  await page.waitForTimeout(12000);
  const b1 = await ambil('v2', 'a1');
  console.log('B sesudah gagal', b1.keputusan, b1.status, 'versi', b1.versi, 'alasan', b1.alasan);
  await shot('p8-B1-langkah7-sesudah-gagal');
  console.log('B kartu v2/a1:\n', await page.locator('[data-potongan="v2/a1"]').innerText().catch(() => '?'));
  await nav(6);
  await shot('p8-B2-langkah6-sesudah-gagal');
  console.log('B langkah6:\n', (await teks()).slice(0, 1500));
  await nav(8);
  await shot('p8-B3-langkah8-sesudah-gagal');
  console.log('B langkah8:\n', (await teks()).slice(0, 1200));
  await ctl('/gerak?gagal=0&lambat=0');
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} catch (e) {
  console.log('GALAT', String(e).slice(0, 600));
} finally {
  await s.browser.close();
}
