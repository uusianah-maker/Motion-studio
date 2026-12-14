// PK-5: halaman Beat Spot "ganti baju ikut video contoh" (5 langkah + tab lama + Katalog Produk) di mode demo.
// Tangkapan layar desktop + HP tiap langkah ke audit/BEATSPOT-V2/, dan tidak boleh ada galat konsol.
// Pakai: npm run build:demo && node audit/BEATSPOT-V2/ui.mjs
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const demo = pathToFileURL(path.join(root, 'demo/motion-studio-demo.html')).href;
const video = path.join(root, 'audit/T01/fixtures/sample_8s_9x16.mp4');
const results = [];
const check = (id, ok, detail = '') => {
  results.push({ id, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ channel: 'chrome', headless: true });
async function jalan(nama, viewport) {
  const ctx = await browser.newContext({ viewport, isMobile: viewport.width < 600, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  // Tombol / kolom / tautan tidak boleh keluar dari lebar layar (kecuali di dalam wadah yang memang bisa digeser menyamping).
  const bebas = async (n) => {
    const keluar = await page.evaluate(() => {
      const lebar = document.documentElement.clientWidth;
      const geser = (el) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const o = getComputedStyle(p).overflowX;
          if (o === 'auto' || o === 'scroll') return true;
        }
        return false;
      };
      return [...document.querySelectorAll('button, label, a, input, select, textarea, [role=tab]')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' && (r.right > lebar + 1 || r.left < -1) && !geser(el);
        })
        .map((el) => `${el.tagName} "${(el.innerText || el.getAttribute('aria-label') || '').slice(0, 40)}" kanan=${Math.round(el.getBoundingClientRect().right)}/${lebar}`);
    });
    check(`${nama} ${n} tidak ada yang keluar layar`, keluar.length === 0, keluar.slice(0, 4).join(' | '));
  };
  const shot = async (n) => {
    await bebas(n);
    await page.screenshot({ path: path.join(here, `${nama}-${n}.png`), fullPage: true });
  };
  await page.goto(`${demo}#/buat/beat-spot`);
  await page.getByRole('tab', { name: /Ganti baju ikut video contoh/ }).waitFor();
  check(`${nama} dua tab`, (await page.getByRole('tab').count()) === 2);
  check(`${nama} tanpa "Spot Spot"`, !/Spot Spot/.test(await page.locator('body').innerText()));

  // Langkah 1
  await page.locator('input[aria-label="Video contoh"]').setInputFiles(video);
  await page.getByRole('button', { name: 'Baca video contoh' }).click();
  await page.getByText('Sepakat di 6 dari 6 titik').waitFor({ timeout: 20000 });
  await page.getByRole('group', { name: 'Garis waktu pola' }).waitFor();
  check(`${nama} L1 butir kuning potongan semu`, (await page.getByRole('group', { name: 'Butir s1' }).count()) === 1);
  check(`${nama} L1 enam baris adegan`, (await page.locator('table[aria-label="Pola per adegan"] tbody tr').count()) === 6);
  await page.waitForTimeout(400);
  check(`${nama} L1 kalimat potongan semu menjelaskan pendapat AI`, /AI tidak melihat ganti baju di sini/.test(await page.locator('body').innerText()));
  await shot('1-video-contoh');
  // pilih ikut sistem lalu kembali ke ikut AI
  await page.getByLabel(/Ikut sistem: dipecah jadi 2 adegan/).check();
  await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Pola per adegan"] tbody tr').length === 7);
  check(`${nama} L1 pecah jadi 7 adegan`, true);
  await page.getByLabel(/Ikut AI: tetap 1 adegan/).check();
  await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Pola per adegan"] tbody tr').length === 6);
  // geser ±1 ketukan
  const jalan1 = await page.locator('table[aria-label="Pola per adegan"] tbody tr').first().locator('.bpNudge b').first().innerText();
  await page.getByRole('button', { name: 'Tambah 1 ketukan (g1)' }).click();
  await page.waitForFunction((v) => document.querySelector('table[aria-label="Pola per adegan"] tbody tr .bpNudge b')?.textContent !== v, jalan1);
  check(`${nama} L1 geser +1 ketukan`, true);
  await page.getByRole('button', { name: 'Kurangi 1 ketukan (g1)' }).click();
  // simpan pola
  await page.getByRole('button', { name: /Simpan sebagai pola tersimpan/ }).click();
  await page.getByLabel('Nama pola tersimpan').fill('Uji audit');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await page.getByText('Tersimpan sebagai "Uji audit"').waitFor();
  check(`${nama} L1 simpan pola tersimpan`, true);
  await page.getByRole('button', { name: /Lanjut: isi footage/ }).click();

  // Langkah 2
  await page.getByText('Klik atau seret footage').first().waitFor();
  check(`${nama} L2 enam kotak adegan`, (await page.locator('.bpSlot[data-adegan]').count()) === 6);
  await page.locator('input[aria-label="Isi banyak footage"]').setInputFiles(Array(6).fill(video));
  await page.getByText(/cukup panjang/).first().waitFor();
  await page.getByLabel('Model sendiri').check();
  await shot('2-footage');
  await page.getByRole('button', { name: /Lanjut: pilih produk/ }).click();

  // Langkah 3
  await page.getByText('Usulan otomatis · klik foto untuk ganti').first().waitFor({ timeout: 20000 });
  check(`${nama} L3 kartu produk per adegan`, (await page.locator('.bpSlot[data-adegan]').count()) === 6);
  await page.getByRole('button', { name: 'Kunci produk adegan 2' }).click();
  check(`${nama} L3 gembok`, (await page.getByText('Terkunci, tidak diganti usulan otomatis').count()) === 1);
  await page.getByRole('button', { name: /Usulkan ulang/ }).click();
  await shot('3-produk');
  await page.getByRole('button', { name: /Buat gambar \(6 gambar AI\)/ }).click();

  // Langkah 4
  await page.getByText('Siap dicek').waitFor({ timeout: 40000 });
  check(`${nama} L4 enam kartu sebelum/sesudah`, (await page.locator('.bpBacard').count()) === 6);
  await page.getByRole('button', { name: /Putar pratinjau kasar/ }).click();
  await page.waitForTimeout(700);
  await shot('4-cek-hasil');
  await page.getByRole('button', { name: /Putar pratinjau|Hentikan pratinjau/ }).click();
  await page.getByRole('button', { name: /Lanjut: setujui/ }).click();

  // Langkah 5
  await page.getByRole('button', { name: /Setujui & buka di Edit/ }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.bpFoot button.primary')?.hasAttribute('disabled'));
  check(`${nama} L5 durasi tidak melebihi sound 23,4 dtk`, /23[,.][0-9]\s*dtk|2[0-2][,.][0-9]\s*dtk/.test(await page.locator('body').innerText()) && !/24[,.]0\s*dtk/.test(await page.locator('body').innerText()));
  await shot('5-setujui');
  await page.getByRole('button', { name: /Setujui & buka di Edit/ }).click();
  await page.getByText('Draf sudah masuk ke timeline').waitFor();
  check(`${nama} L5 setujui`, true);
  await shot('5b-sudah-disetujui');

  // Tab lama
  await page.getByRole('tab', { name: /Potong di ketukan/ }).click();
  await page.getByText('Footage orang (bisa banyak video)').waitFor();
  check(`${nama} tab lama tanpa sakelar AI`, (await page.getByText('Ganti outfit (AI)').count()) === 0);
  await shot('6-tab-potong');

  // Katalog Produk di menu Brand
  await page.goto(`${demo}#/brand/katalog`);
  await page.getByText('Kemeja').first().waitFor();
  check(`${nama} katalog tiga produk`, (await page.locator('.bpProd').count()) === 3);
  await page.getByRole('button', { name: /Tambah produk/ }).click();
  await page.getByRole('group', { name: 'Tambah produk baru' }).waitFor();
  await shot('7-katalog');

  check(`${nama} tanpa galat konsol`, errors.length === 0, errors.join(' | ').slice(0, 300));
  await ctx.close();
}
await jalan('desktop', { width: 1280, height: 900 });
await jalan('hp', { width: 390, height: 844 });
await browser.close();
await fsp.writeFile(path.join(here, 'hasil.json'), JSON.stringify(results, null, 1));
const gagal = results.filter((r) => !r.ok);
console.log(gagal.length ? `GAGAL ${gagal.length}` : `SEMUA LULUS (${results.length})`);
process.exit(gagal.length ? 1 : 0);
