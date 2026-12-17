// §33.10 pilihan "Melambat sebelum berhenti" di langkah 3 Beat Spot (mode demo): pilihan, bawaan 2 ketukan, keterangan, tanpa istilah Inggris,
// tangkapan layar ke audit/BEATSPOT-LAMBAT/. Pakai: npm run build:demo && node audit/BEATSPOT-LAMBAT/ui.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const demo = pathToFileURL(path.join(root, 'demo/motion-studio-demo.html')).href;
const video = path.join(root, 'audit/T01/fixtures/sample_8s_9x16.mp4');
const TERLARANG = /\b(undo|timeline|look|frame|IDR|BPM|end card|tagline|preset|slow|motion|freeze)\b/i;
let gagal = 0;
const check = (id, ok, detail = '') => {
  if (!ok) gagal++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await ctx.addInitScript(() => {
  document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = '.demoBadge{display:none!important}';
    document.head.appendChild(st);
  });
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(`${demo}#/buat/beat-spot`);
await page.getByRole('tab', { name: /Ganti baju ikut video contoh/ }).waitFor();
await page.locator('input[aria-label="Video contoh"]').setInputFiles(video);
await page.getByRole('button', { name: 'Baca video contoh' }).click();
await page.getByText('Sepakat di 6 titik ganti baju').waitFor({ timeout: 20000 });
await page.getByRole('button', { name: /Lanjut: isi footage/ }).click();
await page.getByText('Klik atau seret footage').first().waitFor();
await page.locator('input[aria-label="Isi banyak footage"]').setInputFiles(Array(6).fill(video));
await page.waitForFunction(() => document.querySelectorAll('.bpSlot[data-adegan]').length === 6);
await page.getByLabel('Model sendiri').check();
await page.getByRole('button', { name: /Lanjut: pilih produk/ }).click();
await page.getByText('Usulan otomatis · klik foto untuk ganti').first().waitFor({ timeout: 20000 });

const blok = page.getByLabel('Melambat sebelum berhenti').first();
const pilih = page.locator('select[aria-label="Melambat sebelum berhenti"]');
await pilih.waitFor();
const opsi = await pilih.locator('option').allInnerTexts();
check('pilihan Mati / 1 / 2 (bawaan) / 3 ketukan', JSON.stringify(opsi) === JSON.stringify(['Mati', '1 ketukan', '2 ketukan (bawaan)', '3 ketukan']), opsi.join(' | '));
check('bawaan 2 ketukan', (await pilih.inputValue()) === '2');
const teks = await page.locator('body').innerText();
check('keterangan jelas (setengah kecepatan, tanpa biaya tambahan)', /2 ketukan terakhir sebelum berhenti diputar pelan, setengah kecepatan/.test(teks) && /tanpa biaya tambahan/.test(teks));
const teksBlok = await page.locator('.bpSlot[aria-label="Melambat sebelum berhenti"]').innerText();
check('tanpa istilah Inggris di blok pilihan dan tanpa "Spot Spot" di halaman', !TERLARANG.test(teksBlok) && !/Spot Spot/.test(teks), (teksBlok.match(new RegExp(TERLARANG.source, 'gi')) ?? []).join(','));
await blok.scrollIntoViewIfNeeded();
await page.setViewportSize({ width: 1280, height: 1900 });
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(here, 'langkah-3-melambat-2-ketukan.png') });
await pilih.selectOption('0');
check('Mati: keterangan berubah', /Mati: orangnya berjalan dengan kecepatan biasa sampai berhenti/.test(await page.locator('body').innerText()));
await pilih.selectOption('3');
await page.waitForTimeout(150);
await page.screenshot({ path: path.join(here, 'langkah-3-melambat-3-ketukan.png') });
check('3 ketukan: keterangan berubah', /3 ketukan terakhir sebelum berhenti diputar pelan/.test(await page.locator('body').innerText()));
check('tidak ada galat konsol', errors.length === 0, errors.slice(0, 2).join(' | '));
await browser.close();
if (gagal) process.exit(1);
