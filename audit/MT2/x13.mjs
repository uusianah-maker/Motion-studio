import { buka } from './lib.mjs';
const s = await buka(); const { page, shot, teks } = s;
const P=(await s.api('GET','/api/mt2/proyek')).body.proyek[0].project_id;
await page.locator('.mt2Nav button').nth(0).click(); await page.waitForTimeout(1200); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
await page.locator('.mt2Nav button').nth(7).click(); await page.waitForTimeout(1500);
console.log((await teks()).slice(0, 400));
await shot('p13-langkah8-semua-digabung');
process.exit(0);
