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
  // Lencana demo menempel di layar dan menutupi isi: sembunyikan saat memotret.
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
  // Halaman digulir di dalam wadah (bukan di jendela), jadi fullPage tidak cukup. Jendela dibuat setinggi seluruh isi
  // (menu samping ikut memanjang di atasnya, tidak tergambar di tengah), semua foto dipaksa termuat, lalu dipotret utuh.
  // Daftar `harusTerlihat` = tulisan yang wajib ada utuh di dalam gambar.
  const shot = async (n, harusTerlihat = []) => {
    await bebas(n);
    await page.setViewportSize(viewport);
    const ukur = () =>
      page.evaluate(() => {
        const wadah = [...document.querySelectorAll('.page, main, body, html')];
        const lebih = Math.max(0, ...wadah.map((el) => el.scrollHeight - el.clientHeight));
        return { lebih, tinggi: window.innerHeight };
      });
    for (let i = 0; i < 3; i++) {
      const u = await ukur();
      if (u.lebih < 2) break;
      await page.setViewportSize({ width: viewport.width, height: Math.min(9000, u.tinggi + u.lebih + 8) });
      await page.waitForTimeout(150);
    }
    await page.evaluate(() => document.querySelectorAll('img').forEach((i) => (i.loading = 'eager')));
    let belum = [];
    try {
      await page.waitForFunction(() => [...document.images].filter((i) => i.getAttribute('src')).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 8000 });
    } catch {
      belum = await page.evaluate(() => [...document.images].filter((i) => i.getAttribute('src') && !(i.complete && i.naturalWidth > 0)).map((i) => (i.alt || i.src).slice(0, 40)));
    }
    check(`${nama} ${n} semua foto termuat`, belum.length === 0, belum.slice(0, 4).join(' | '));
    await page.waitForTimeout(150);
    const sisa = await ukur();
    check(`${nama} ${n} seluruh isi ada di gambar`, sisa.lebih < 2, `sisa gulir ${sisa.lebih}px`);
    for (const t of harusTerlihat) {
      const loc = page.getByText(t, { exact: false }).first();
      const box = await loc.boundingBox().catch(() => null);
      const tinggi = page.viewportSize().height;
      check(`${nama} ${n} terlihat utuh: ${String(t).slice(0, 45)}`, !!box && box.y >= 0 && box.y + box.height <= tinggi && box.x >= 0 && box.x + box.width <= viewport.width + 1, box ? `y=${Math.round(box.y)}..${Math.round(box.y + box.height)}/${tinggi}` : 'tidak ada');
    }
    await page.screenshot({ path: path.join(here, `${nama}-${n}.png`) });
    await page.setViewportSize(viewport);
    await page.waitForTimeout(100);
  };
  await page.goto(`${demo}#/buat/beat-spot`);
  await page.getByRole('tab', { name: /Ganti baju ikut video contoh/ }).waitFor();
  check(`${nama} dua tab`, (await page.getByRole('tab').count()) === 2);
  check(`${nama} tanpa "Spot Spot"`, !/Spot Spot/.test(await page.locator('body').innerText()));

  // Langkah 1
  await page.locator('input[aria-label="Video contoh"]').setInputFiles(video);
  await page.getByRole('button', { name: 'Baca video contoh' }).click();
  await page.getByText('Sepakat di 6 titik ganti baju · 1 potongan lain perlu dipilih').waitFor({ timeout: 20000 });
  await page.getByRole('group', { name: 'Garis waktu pola' }).waitFor();
  check(`${nama} L1 butir kuning potongan semu`, (await page.getByRole('group', { name: 'Butir s1' }).count()) === 1);
  check(`${nama} L1 enam baris adegan`, (await page.locator('table[aria-label="Pola per adegan"] tbody tr').count()) === 6);
  await page.waitForTimeout(400);
  check(`${nama} L1 kalimat potongan semu menjelaskan pendapat AI`, /AI tidak melihat ganti baju di sini/.test(await page.locator('body').innerText()));
  await shot('1-video-contoh', ['Waktu ganti baju', 'Simpan sebagai pola tersimpan', 'Sepakat di 6 titik ganti baju']);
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
  await shot('2-footage', ['Adegan 1', 'Adegan 6']);
  await page.getByRole('button', { name: /Lanjut: pilih produk/ }).click();

  // Langkah 3
  await page.getByText('Usulan otomatis · klik foto untuk ganti').first().waitFor({ timeout: 20000 });
  check(`${nama} L3 kartu produk per adegan`, (await page.locator('.bpSlot[data-adegan]').count()) === 6);
  await page.getByRole('button', { name: 'Kunci produk adegan 2' }).click();
  check(`${nama} L3 gembok`, (await page.getByText('Terkunci, tidak diganti usulan otomatis').count()) === 1);
  await page.getByRole('button', { name: /Usulkan ulang/ }).click();
  await page.getByText(/dipakai 2 ketukan \(1,0 dtk\)/).first().waitFor({ timeout: 8000 }).catch(() => {});
  const teks3 = await page.locator('body').innerText();
  check(`${nama} L3 teks penutup jelas`, /video penutup 1,37 dtk/.test(teks3) && /dipakai 2 ketukan \(1,0 dtk\)/.test(teks3));
  await shot('3-produk', ['Adegan 1', 'Adegan 2', 'Adegan 5', 'Adegan 6', 'Terkunci, tidak diganti usulan otomatis', 'Penutup:', 'Jenis penutup', 'Pengaturan lain']);
  await page.getByRole('button', { name: /Buat gambar \(6 gambar AI\)/ }).click();

  // Langkah 4
  await page.getByText('Siap dicek').waitFor({ timeout: 40000 });
  check(`${nama} L4 enam kartu sebelum/sesudah`, (await page.locator('.bpBacard').count()) === 6);
  await page.getByRole('button', { name: /Putar pratinjau kasar/ }).click();
  await page.waitForTimeout(700);
  await shot('4-cek-hasil', ['Adegan 1', 'Adegan 6']);
  await page.getByRole('button', { name: /Putar pratinjau|Hentikan pratinjau/ }).click();
  await page.getByRole('button', { name: /Lanjut: setujui/ }).click();

  // Langkah 5
  await page.getByRole('button', { name: /Setujui & buka di Edit/ }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.bpFoot button.primary')?.hasAttribute('disabled'));
  const durasiTeks = await page.locator('.stat', { has: page.locator('small', { hasText: /^Durasi$/ }) }).first().locator('b').innerText();
  const durasi = parseFloat(durasiTeks.replace(',', '.'));
  check(`${nama} L5 durasi tidak melebihi sound 23,43 dtk`, Number.isFinite(durasi) && durasi <= 23.43, `Durasi = "${durasiTeks}"`);
  await shot('5-setujui', ['Setujui & buka di Edit']);
  await page.getByRole('button', { name: /Setujui & buka di Edit/ }).click();
  await page.getByText('Draf sudah masuk ke timeline').waitFor();
  check(`${nama} L5 setujui`, true);
  await shot('5b-sudah-disetujui', ['Draf sudah masuk ke timeline']);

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
  await shot('7-katalog', ['Tambah produk baru']);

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
