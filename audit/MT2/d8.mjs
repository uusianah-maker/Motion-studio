// After cancelling a redo: is the old (paid, approved) clip still usable in step 7/8?
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
try {
  const pid = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  await page.locator('.mt2Nav button').nth(0).click();
  await page.waitForTimeout(800);
  await page.locator('select').first().selectOption(pid);
  await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(6).click();
  await page.waitForTimeout(2500);
  await shot('30-langkah7-setelah-batal-ulang');
  console.log('STEP7:\n', (await teks()).slice(0, 600));
  console.log('V2 potongan 2 di layar?', (await page.getByRole('button', { name: 'Setujui V2 potongan 2' }).count()) > 0);
  const g = await api('POST', `/api/mt2/proyek/${pid}/gabung`, { variasi_ids: ['v2'] });
  console.log('gabung v2', g.status, JSON.stringify(g.body).slice(0, 400));
  await page.locator('.mt2Nav button').nth(7).click();
  await page.waitForTimeout(2000);
  await shot('31-langkah8-setelah-batal-ulang');
  console.log('ERR', JSON.stringify(s.errors));
} finally {
  await s.browser.close();
}
