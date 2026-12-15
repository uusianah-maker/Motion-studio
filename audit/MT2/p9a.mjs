// Putaran 9 (audit): Ulang -> Batalkan, Ulang -> gagal, lalu gabung & unduh langkah 8 memakai potongan lama.
// Di akhir: Ulang lambat dibiarkan jalan supaya server bisa dimatikan di tengahnya (uji mulai ulang di p9b).
import { buka, ctl } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
const galat = () => page.evaluate(() => [...document.querySelectorAll('.notice.error, .notice.bad, [role="alert"]')].map((e) => e.innerText.trim()).filter(Boolean));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const ambil = async (v, k) => (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === v && p.kunci === k);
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
  await page.getByRole('button', { name: 'Setuju, gerakkan ulang' }).click();
  await page.waitForTimeout(3000);
  const a1 = await ambil('v1', 'a2');
  console.log('A sesudah setuju', a1.keputusan, a1.status, 'versi', a1.versi);
  await shot('p9-A1-langkah7-sedang-ulang', false);
  console.log('A langkah7:\n', (await teks()).slice(0, 900));
  await nav(8);
  console.log('A langkah8 saat sedang ulang:\n', (await teks()).slice(0, 900));
  await shot('p9-A1b-langkah8-sedang-ulang');
  await nav(6);
  const batal = page.getByRole('button', { name: /Batalkan/ }).first();
  console.log('A tombol batal ada?', await batal.count());
  if (await batal.count()) await batal.click();
  await page.waitForTimeout(4000);
  const a2 = await ambil('v1', 'a2');
  console.log('A sesudah batal', a2.keputusan, a2.status, 'versi', a2.versi, 'alasan', a2.alasan);
  await shot('p9-A2-langkah6-sesudah-batal');
  console.log('A langkah6 sesudah batal:\n', (await teks()).slice(0, 1200));
  console.log('A galat', JSON.stringify(await galat()));
  await nav(7);
  await shot('p9-A3-langkah7-sesudah-batal');
  console.log('A kartu v1/a2:\n', await page.locator('[data-potongan="v1/a2"]').innerText().catch(() => '?'));

  // ---------- B: ulang -> gagal
  await ctl('/gerak?gagal=1&lambat=1000');
  const b0 = await ambil('v2', 'a1');
  console.log('B sebelum', b0.keputusan, b0.status, 'versi', b0.versi);
  await page.getByRole('button', { name: 'Ulang V2 potongan 1' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Setuju, gerakkan ulang' }).click();
  await page.waitForTimeout(12000);
  const b1 = await ambil('v2', 'a1');
  console.log('B sesudah gagal', b1.keputusan, b1.status, 'versi', b1.versi, 'alasan', b1.alasan);
  await shot('p9-B1-langkah7-sesudah-gagal');
  console.log('B kartu v2/a1:\n', await page.locator('[data-potongan="v2/a1"]').innerText().catch(() => '?'));
  console.log('B galat', JSON.stringify(await galat()));
  await nav(6);
  await shot('p9-B2-langkah6-sesudah-gagal');
  console.log('B langkah6:\n', (await teks()).slice(0, 1200));
  await ctl('/gerak?gagal=0&lambat=0');

  // ---------- C: gabung semua + unduh
  await nav(8);
  const gb = page.getByRole('button', { name: /Gabung semua variasi/ });
  console.log('C tombol gabung', await gb.innerText(), await gb.isEnabled());
  if (await gb.isEnabled()) await gb.click();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(3000);
    const h = (await api('GET', U)).body.proyek.hasil;
    if (h.length === 2 && h.every((x) => x.status === 'siap' || x.status === 'gagal')) break;
  }
  await page.waitForTimeout(2500);
  const hasil = (await api('GET', U)).body.proyek.hasil;
  console.log('C hasil', JSON.stringify(hasil.map((h) => [h.variasi_id, h.status, h.alasan, h.durasi])));
  await shot('p9-C1-langkah8-sesudah-gabung');
  console.log('C langkah8:\n', (await teks()).slice(0, 1200));
  const unduhBtn = page.getByRole('button', { name: /Unduh variasi ini/ });
  if (await unduhBtn.isEnabled()) {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), unduhBtn.click()]);
    console.log('C unduh nama', dl.suggestedFilename());
  } else console.log('C tombol unduh mati');
  console.log('C galat', JSON.stringify(await galat()));

  // ---------- D: Ulang lambat dibiarkan jalan (server dimatikan dari luar)
  await ctl('/gerak?lambat=120000');
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V2 potongan 2' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Setuju, gerakkan ulang' }).click();
  await page.waitForTimeout(4000);
  const d1 = await ambil('v2', 'a2');
  console.log('D sebelum mati', d1.keputusan, d1.status, 'versi', d1.versi);
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} catch (e) {
  console.log('GALAT', String(e).slice(0, 600));
  await shot('p9-galat-p9a', false).catch(() => undefined);
} finally {
  await s.browser.close();
}
