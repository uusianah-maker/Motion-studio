// Steps 5-8 through the UI with the fake engine; then HP width screenshots of every step.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { buka, ctl, EVID } from './lib.mjs';

const s = await buka();
const { page, shot, teks, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1200));
const tungguTeks = async (re, ms = 90000) => {
  const akhir = Date.now() + ms;
  while (Date.now() < akhir) {
    if (re.test(await teks())) return true;
    await page.waitForTimeout(1500);
  }
  return false;
};
try {
  await nav(1);
  const sel = page.locator('select').first();
  const pid = (await sel.evaluate((e) => [...e.options].map((o) => o.value))).find((v) => v.startsWith('mt2-'));
  await sel.selectOption(pid);
  await page.waitForTimeout(2000);

  // step 5
  await nav(5);
  await page.waitForTimeout(1500);
  await shot('p14-16-langkah5-perkiraan');
  console.log('STEP5 before:\n', await teks());
  await page.getByRole('button', { name: /Setuju, buat gambar/ }).click();
  await page.waitForTimeout(2000);
  await shot('p14-17-langkah5-proses');
  console.log('done5', await tungguTeks(/0 gambar belum siap|Setujui semua yang siap/));
  await page.waitForTimeout(6000);
  await shot('p14-18-langkah5-gambar-siap');
  console.log('STEP5 after:\n', await teks());
  for (const v of ['v1', 'v2']) {
    await page.getByLabel('Variasi', { exact: true }).selectOption(v);
    await page.waitForTimeout(600);
    const b = page.getByRole('button', { name: /Setujui semua yang siap/ });
    if (await b.count()) await b.click();
    await page.waitForTimeout(1200);
  }
  await shot('p14-19-langkah5-disetujui');

  // step 6
  await nav(6);
  await page.waitForTimeout(1500);
  await shot('p14-20-langkah6-perkiraan');
  console.log('STEP6 before:\n', await teks());
  await page.getByRole('button', { name: /Setuju, gerakkan/ }).click();
  await page.waitForTimeout(3000);
  await shot('p14-21-langkah6-proses');
  console.log('STEP6 proses:\n', await teks());
  console.log('tugas', JSON.stringify((await api('GET', `/api/mt2/tugas?project_id=${pid}`)).body.tugas.map((t) => [t.jenis, t.state])));
  await page.waitForTimeout(30000);
  console.log('STEP6 after:\n', await teks());
  await shot('p14-22-langkah6-selesai');
  console.log('fake provider max paralel POST =', await ctl('/stat'));

  // step 7
  await nav(7);
  await page.waitForTimeout(8000);
  await shot('p14-23-langkah7-cek-mutu');
  console.log('STEP7:\n', await teks());
  const setuju = page.getByRole('button', { name: /^Setujui V\d potongan/ });
  const n = await setuju.count();
  for (let i = 0; i < n; i++) {
    await setuju.nth(i).click();
    await page.waitForTimeout(900);
  }
  await page.waitForTimeout(1500);
  await shot('p14-24-langkah7-disetujui');

  // step 8
  await nav(8);
  await page.waitForTimeout(1500);
  await shot('p14-25-langkah8-awal');
  console.log('STEP8 before:\n', await teks());
  const g = page.getByRole('button', { name: /Gabung/ }).first();
  console.log('gabung btn', await g.innerText().catch(() => '?'));
  await g.click();
  await page.waitForTimeout(25000);
  await shot('p14-26-langkah8-hasil');
  console.log('STEP8 after:\n', await teks());
  const z = page.getByRole('button', { name: /ZIP/ });
  if (await z.count()) {
    try {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), z.first().click()]);
      const f = path.join(EVID, 'p14-hasil.zip');
      await dl.saveAs(f);
      console.log('zip size', (await fsp.stat(f)).size, dl.suggestedFilename());
    } catch (e) {
      console.log('ZIP GAGAL', String(e).slice(0, 300));
    }
  }

  // HP 375 px: every step
  await page.setViewportSize({ width: 375, height: 812 });
  for (let i = 1; i <= 8; i++) {
    await page.locator('.mt2Nav button').nth(i - 1).click();
    await page.waitForTimeout(1500);
    const lebar = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    console.log(`HP langkah ${i} scrollWidth/innerWidth`, lebar);
    await shot(`p14-hp-375-langkah${i}`);
  }
  console.log('ERR', s.errors);
} finally {
  await s.browser.close();
}
