// Setup: brand, MT2 project + seeded step-1 transfer job, keys pasted through the Kunci API screen.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { buka, ctl, SCRATCH } from './lib.mjs';

const KUNCI_GPT = 'sk-auditPalsuGPT1234567890abcdWXYZ';
const KUNCI_BELI = 'bk-auditPalsuBELI0987654321QRST';
const s = await buka();
const { page, shot, teks, api } = s;
try {
  let b = await api('GET', '/api/brands');
  if (!b.body.brands.length) console.log('brand', JSON.stringify(await api('POST', '/api/brands', { kit: { name: 'Aysilla Uji', kode: 'AYS' } })));
  b = await api('GET', '/api/brands');
  const brandId = b.body.brands[0].brand_id;
  const p = await api('POST', '/api/mt2/proyek', { nama: 'Audit MT2', brand_id: brandId });
  const pid = p.body.proyek.inti.project_id;
  console.log('proyek', pid, p.status);
  const seed = JSON.parse(await ctl(`/seed?pid=${pid}`));
  const at = await api('POST', `/api/mt2/proyek/${pid}/atur`, { expected_revision: p.body.proyek.inti.revision, transfer_job_id: seed.job });
  console.log('atur', at.status, JSON.stringify(at.body).slice(0, 200));
  await fsp.writeFile(path.join(SCRATCH, 'pid-proyek.txt'), pid);

  // keys through the UI
  await page.getByRole('button', { name: 'Buka Kunci API' }).click();
  await page.waitForTimeout(600);
  const isi = async (judul, k) => {
    const inp = page.getByLabel(`Tempel kunci untuk ${judul}`);
    await inp.fill(k);
    await inp.press('Enter');
    await page.waitForTimeout(1500);
  };
  await isi('Gambar — GPT Image (Codex)', KUNCI_GPT);
  await isi('Gambar — Nano Banana', KUNCI_BELI);
  await isi('Video — Omni Flash 1.2', KUNCI_BELI);
  for (const [lbl, v] of [['Harga per gambar untuk Gambar — GPT Image (Codex)', '700'], ['Harga per gambar untuk Gambar — Nano Banana', '300'], ['Harga per potongan untuk Video — Omni Flash 1.2', '2500']]) {
    await page.getByLabel(lbl).fill(v);
    await page.getByLabel(lbl).blur();
    await page.waitForTimeout(700);
  }
  await page.waitForTimeout(800);
  await shot('p14-03-kunci-api-terisi');
  const txt = await teks();
  console.log('KUNCI TEXT:\n', txt);
  const html = await page.content();
  console.log('LEAK in page?', html.includes(KUNCI_GPT) || html.includes(KUNCI_BELI));
  const sl = await api('GET', '/api/ai/mt2-slot');
  console.log('LEAK in API?', JSON.stringify(sl.body).includes('auditPalsu'), JSON.stringify(sl.body).slice(0, 900));
  // mobile Kunci API
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(500);
  await shot('p14-04-kunci-api-hp-375');
  console.log('scrollW', await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]));
  console.log('ERR', s.errors);
} finally {
  await s.browser.close();
}
