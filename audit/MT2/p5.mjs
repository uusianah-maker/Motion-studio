// Putaran 3: label sudut muka di 375px, galat tidak ikut pindah langkah, tanda mesin ikut diperbarui.
import { buka } from './lib.mjs';
const s = await buka({ width: 375, height: 800, mobile: true });
const { page, shot } = s;
try {
  const pil = () => page.locator('.mt2Pill').allInnerTexts();
  // 1. kartu muka
  await page.locator('.mt2Nav button').nth(0).click();
  const sel = page.locator('select').first();
  const pid = (await sel.evaluate((e) => [...e.options].map((o) => o.value))).find((v) => v.startsWith('mt2-'));
  if (pid) await sel.selectOption(pid);
  await page.waitForTimeout(2000);
  await page.locator('.mt2Nav button').nth(1).click();
  await page.waitForTimeout(1500);
  const opt = page.getByRole('option').first();
  if (await opt.count()) { await opt.click(); await page.waitForTimeout(1500); }
  const r = await page.evaluate(() => [...document.querySelectorAll('.mt2Faces .mt2Tile')].map((t) => {
    const c = t.querySelector('.mt2Cap').getBoundingClientRect();
    const bs = [...t.querySelectorAll('.mt2Re button, .mt2Re label, .mt2Re .btn')].map((b) => b.getBoundingClientRect());
    const tabrak = bs.some((b) => !(b.right <= c.left || b.left >= c.right || b.bottom <= c.top || b.top >= c.bottom));
    return { cap: t.querySelector('.mt2Cap').innerText, tabrak, n: bs.length };
  }));
  console.log('muka', JSON.stringify(r));
  await page.locator('.mt2Faces').first().scrollIntoViewIfNeeded();
  await shot('p5-a09-hp375-label-sudut-muka');
  // 2. galat tidak ikut pindah
  await page.evaluate(async () => { });
  console.log('pil awal', JSON.stringify(await pil()));
  // 3. tanda mesin: hapus kunci lalu tempel di layar Kunci API
  await page.getByRole('button', { name: 'Buka Kunci API' }).click();
  await page.waitForTimeout(800);
  const hapus = page.getByRole('button', { name: /hapus kunci/i }).first();
  console.log('tombol hapus', await hapus.count());
  if (await hapus.count()) { await hapus.click(); await page.waitForTimeout(1500); }
  console.log('pil setelah hapus', JSON.stringify(await pil()));
  const inp = page.locator('input[placeholder^="tempel kunci"]').first();
  await inp.fill('sk-auditPalsuGPT1234567890abcdWXYZ'); await inp.press('Enter');
  await page.waitForTimeout(2500);
  console.log('pil setelah tempel', JSON.stringify(await pil()));
  await shot('p5-03-kunci-api-pil-ikut');
  console.log('ERR', JSON.stringify(s.errors));
} finally { await s.browser.close(); }
