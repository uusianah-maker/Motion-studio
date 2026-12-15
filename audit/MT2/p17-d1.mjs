import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buka, EVID } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const s = await buka();
const { page, shot, teks, api } = s;
try {
  // approved preview, for comparison
  const prev = await s.ctx.newPage();
  await prev.goto(pathToFileURL(path.join(here, '../../docs/motion-transfer-v2/preview-motion-transfer-v2.html')).href);
  await prev.waitForTimeout(800);
  await prev.screenshot({ path: path.join(EVID, 'p17-00-preview-disetujui.png'), fullPage: true });
  console.log('PREVIEW TEXT:\n', (await prev.evaluate(() => document.body.innerText)).slice(0, 5000));
  await prev.close();

  await shot('p17-01-langkah1-kosong');
  console.log('STEP1 TEXT:\n', await teks());
  console.log('NAV:\n', await page.evaluate(() => document.querySelector('.mt2Nav')?.innerText));
  console.log('HEADER:\n', await page.evaluate(() => document.querySelector('.mt2Top')?.innerText));

  // Kunci API screen
  await page.getByRole('button', { name: 'Buka Kunci API' }).click();
  await page.waitForTimeout(800);
  await shot('p17-02-kunci-api-kosong');
  console.log('KUNCI TEXT:\n', await teks());
  console.log('slot api', JSON.stringify(await api('GET', '/api/ai/mt2-slot')));
  console.log('ERR', s.errors);
} finally {
  await s.browser.close();
}
