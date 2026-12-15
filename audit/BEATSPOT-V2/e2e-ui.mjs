// PK-6: halaman Beat Spot di Chrome sungguhan terhadap server sungguhan (mesin sungguhan, AI palsu).
// UI-1 alur utuh (unggah video contoh -> baca -> 6 footage -> kunci produk -> buat gambar -> cek -> setujui -> draf di Edit)
// UI-2 tanpa AI (centang dimatikan), UI-3 pola lama 4-4-4. Tangkapan layar: audit/BEATSPOT-V2/e2e-ui-*.png
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { daftarJob, bacaJson, jobDir, ukurDraf } from './e2e-api.mjs';
import { here, core } from './e2e-lib.mjs';

/** Polling lewat evaluate (waitForFunction memakai eval, ditolak CSP situs: script-src 'self'). */
export async function tungguFungsi(page, fn, arg = null, timeout = 15000) {
  const akhir = Date.now() + timeout;
  while (Date.now() < akhir) {
    if (await page.evaluate(fn, arg)) return true;
    await page.waitForTimeout(150);
  }
  throw new Error(`menunggu kondisi halaman habis waktu (${timeout} ms)`);
}

const DEPAN = { width: 1280, height: 900 };

/** Jendela dibuat setinggi seluruh isi lalu dipotret utuh; semua foto dipaksa termuat; tulisan wajib dicek terlihat. */
export function buatPemotret(page, nama, check, viewport = DEPAN) {
  return async (n, harusTerlihat = []) => {
    await page.setViewportSize(viewport);
    const ukur = () =>
      page.evaluate(() => {
        const wadah = [...document.querySelectorAll('.page, main, body, html')];
        return { lebih: Math.max(0, ...wadah.map((el) => el.scrollHeight - el.clientHeight)), tinggi: window.innerHeight };
      });
    for (let i = 0; i < 3; i++) {
      const u = await ukur();
      if (u.lebih < 2) break;
      await page.setViewportSize({ width: viewport.width, height: Math.min(9000, u.tinggi + u.lebih + 8) });
      await page.waitForTimeout(200);
    }
    await page.evaluate(() => document.querySelectorAll('img').forEach((i) => (i.loading = 'eager')));
    let belum = [];
    try {
      await tungguFungsi(page, () => [...document.images].filter((i) => i.getAttribute('src')).every((i) => i.complete && i.naturalWidth > 0), null, 15000);
    } catch {
      belum = await page.evaluate(() => [...document.images].filter((i) => i.getAttribute('src') && !(i.complete && i.naturalWidth > 0)).map((i) => (i.alt || i.src).slice(0, 40)));
    }
    check(`${nama} ${n} semua foto termuat`, belum.length === 0, belum.slice(0, 4).join(' | '));
    await page.waitForTimeout(200);
    const sisa = await ukur();
    check(`${nama} ${n} seluruh isi ada di gambar`, sisa.lebih < 2, `sisa gulir ${sisa.lebih}px`);
    for (const t of harusTerlihat) {
      const box = await page.getByText(t, { exact: false }).first().boundingBox().catch(() => null);
      const tinggi = page.viewportSize().height;
      check(`${nama} ${n} terlihat utuh: ${String(t).slice(0, 45)}`, !!box && box.y >= 0 && box.y + box.height <= tinggi && box.x >= 0 && box.x + box.width <= viewport.width + 1, box ? `y=${Math.round(box.y)}..${Math.round(box.y + box.height)}/${tinggi}` : 'tidak ada');
    }
    await page.screenshot({ path: path.join(here, `e2e-ui-${nama}-${n}.png`) });
    await page.setViewportSize(viewport);
    await page.waitForTimeout(100);
  };
}

const IGNORE = /MEDIA_ERR|DEMUXER|PIPELINE|ERR_ABORTED|Failed to load resource: net::ERR|status of 416/;

async function bukaHalaman(browser, server, errors, viewport = DEPAN) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && !IGNORE.test(m.text()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const respons = [];
  page.on('response', (r) => r.status() >= 400 && r.status() !== 416 && !/\/proxy|\/stream|\.mp4/.test(r.url()) && respons.push(`${r.status()} ${new URL(r.url()).pathname}`));
  await page.goto(`http://127.0.0.1:${server.port}/#token=${server.app.token}`);
  await page.getByRole('navigation', { name: 'Navigasi utama' }).waitFor({ timeout: 30000 });
  await page.evaluate(() => (window.location.hash = '#/buat/beat-spot'));
  await page.getByRole('tab', { name: /Ganti baju ikut video contoh/ }).waitFor({ timeout: 30000 });
  return { ctx, page, respons };
}

/** Proyek terbaru berawalan "Beat Spot" (dibuat halaman) -> id, dan job pola + outfit terakhir yang dipakai. */
async function cariProyek(call, wsRoot, sesudah) {
  const r = await call('/api/projects');
  const daftar = (r.json.projects ?? r.json ?? []).filter((p) => /^Beat Spot/.test(p.name) && !sesudah.has(p.project_id));
  const p = daftar.at(-1) ?? daftar[0];
  if (!p) return null;
  const jobs = daftarJob(wsRoot, p.project_id);
  const pola = jobs.filter((j) => j.status.mode === 'pola').at(-1);
  const rakit = jobs.filter((j) => j.status.mode === 'outfit' && j.status.state === 'siap').filter((j) => {
    try {
      return bacaJson(path.join(jobDir(wsRoot, p.project_id, j.id), 'out', 'outfit.json')).tahap === 'rakit';
    } catch {
      return false;
    }
  }).at(-1);
  return { pid: p.project_id, nama: p.name, polaJid: pola?.id ?? null, rakitJid: rakit?.id ?? null };
}

export async function jalankanUi({ server, W, ai, check, bukti, log, wsRoot, call }) {
  const bahan = W.bahan;
  const ada = new Set(((await call('/api/projects')).json.projects ?? []).map((p) => p.project_id));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  const adaGambar0 = ai.state.gambar.length;
  try {
    // =============================================================================================== UI-1
    {
      const { ctx, page, respons } = await bukaHalaman(browser, server, errors);
      const shot = buatPemotret(page, '1', check);
      const cek = (id, ok, d) => check(`UI1 ${id}`, ok, d);
      cek('dua tab: ganti baju ikut video contoh + potong di ketukan', (await page.getByRole('tab').count()) === 2 && (await page.getByRole('tab', { name: /Potong di ketukan \(tanpa AI\)/ }).count()) === 1);
      cek('nama fitur "Beat Spot" tanpa pengulangan', !/Spot Spot/.test(await page.locator('body').innerText()));
      // ---- Langkah 1
      await page.locator('input[aria-label="Video contoh"]').setInputFiles(bahan.contoh);
      cek('"Cek juga dengan AI" aktif sejak awal', await page.getByLabel('Cek juga dengan AI').isChecked());
      await page.getByRole('button', { name: 'Baca video contoh' }).click();
      await page.getByText('Sepakat di 6 titik ganti baju').first().waitFor({ timeout: 420000 });
      await page.getByRole('group', { name: 'Garis waktu pola' }).waitFor({ timeout: 20000 });
      cek('L1 enam baris adegan', (await page.locator('table[aria-label="Pola per adegan"] tbody tr').count()) === 6);
      cek('L1 butir kuning potongan semu', (await page.getByRole('group', { name: 'Butir s1' }).count()) === 1);
      cek('L1 teks: sistem dan AI sepakat di 6 titik, 1 potongan lain dipilih tim', /1 potongan lain perlu dipilih/.test(await page.locator('body').innerText()));
      await shot('1-video-contoh', ['Waktu ganti baju', 'Sepakat di 6 titik ganti baju']);
      await page.getByLabel(/Ikut sistem: dipecah jadi 2 adegan/).click();
      await tungguFungsi(page, () => document.querySelectorAll('table[aria-label="Pola per adegan"] tbody tr').length === 7, null, 15000);
      cek('L1 pilih "ikut sistem" -> 7 adegan', true);
      await page.getByLabel(/Ikut AI: 1 adegan/).click();
      await tungguFungsi(page, () => document.querySelectorAll('table[aria-label="Pola per adegan"] tbody tr').length === 6, null, 15000);
      cek('L1 pilih kembali "ikut AI" -> 6 adegan', true);
      const a1 = await page.locator('table[aria-label="Pola per adegan"] tbody tr').first().locator('.bpNudge b').first().innerText();
      await page.getByRole('button', { name: 'Tambah 1 ketukan jalan adegan 1' }).click();
      await tungguFungsi(page, (v) => document.querySelector('table[aria-label="Pola per adegan"] tbody tr .bpNudge b')?.textContent !== v, a1, 15000);
      await page.getByRole('button', { name: 'Kurangi 1 ketukan jalan adegan 1' }).click();
      await tungguFungsi(page, (v) => document.querySelector('table[aria-label="Pola per adegan"] tbody tr .bpNudge b')?.textContent === v, a1, 15000);
      cek('L1 geser ±1 ketukan dan kembali', true);
      await page.getByRole('button', { name: /Simpan sebagai pola tersimpan/ }).click();
      await page.getByLabel('Nama pola tersimpan').fill('Uji ujung ke ujung');
      await page.getByRole('button', { name: 'Simpan', exact: true }).click();
      await page.getByText('Tersimpan sebagai "Uji ujung ke ujung"').waitFor({ timeout: 30000 });
      cek('L1 simpan sebagai pola tersimpan', true);
      await page.getByRole('button', { name: /Lanjut: isi footage/ }).click();

      // ---- Langkah 2
      await page.getByText('Klik atau seret footage').first().waitFor();
      cek('L2 enam kotak adegan', (await page.locator('.bpSlot[data-adegan]').count()) === 6);
      const f = (n) => bahan.footage.find((x) => path.basename(x).startsWith(n));
      const isi = async (no, file) => {
        await page.locator(`input[aria-label="Footage adegan ${no}"]`).setInputFiles(file);
        await page.locator(`.bpSlot[data-adegan="a${no}"] .bpNeed`).filter({ hasText: /cukup panjang|dipilih|Terlalu pendek/ }).waitFor({ timeout: 30000 });
      };
      const pakai = async (no, dariNo) => {
        await page.locator(`select[aria-label="Pakai footage lain untuk adegan ${no}"]`).selectOption({ label: `Adegan ${dariNo}` });
        await page.locator(`.bpSlot[data-adegan="a${no}"] .bpNeed`).filter({ hasText: /memakai footage yang sama|footage yang dipinjam/ }).waitFor({ timeout: 10000 });
      };
      const lanjut = page.getByRole('button', { name: /Lanjut: pilih produk/ });
      // a. footage kurang (hanya 5 kotak terisi) -> tombol lanjut mati
      await isi(1, f('konten-ai-1'));
      await isi(2, f('DJI_0023'));
      await isi(3, f('IMG_0799'));
      await isi(4, f('IMG_0795'));
      await pakai(5, 1);
      await page.getByLabel('Model sendiri').check();
      cek('L2 footage kurang (5 dari 6 kotak): tombol lanjut mati', await lanjut.isDisabled());
      await shot('2a-footage-kurang', ['Adegan 6', 'Belum diisi']);
      // b. footage terlalu pendek: urutan polos 1..4 -> adegan 3 dan 4 pendek (Chrome bisa membaca panjangnya?)
      await pakai(6, 2);
      const merah = async () => {
        const hasil = [];
        for (const no of [1, 2, 3, 4, 5, 6]) if (/Terlalu pendek/.test(await page.locator(`.bpSlot[data-adegan="a${no}"] .bpNeed`).innerText())) hasil.push(no);
        return hasil;
      };
      const m2b = await merah();
      if (m2b.length === 0 && (await page.locator('.bpNeed').allInnerTexts()).every((t) => !/cukup panjang/.test(t))) {
        // Chrome tidak membaca panjang footage (HEVC): halaman tidak bisa menandai merah. Dicatat DILEWATI, bukan lulus.
        bukti.dilewati = [...(bukti.dilewati ?? []), 'UI1 L2 footage terlalu pendek: Chrome tidak membaca panjang footage; hanya mesin yang menolak (A5-05)'];
        console.log('SKIP UI1 L2 footage terlalu pendek (Chrome tidak membaca panjang footage)');
      } else {
        cek('L2 urutan polos: tepat 2 kotak merah (adegan 3 dan 4), peringatan tampil, tombol lanjut mati', JSON.stringify(m2b) === '[3,4]' && (await page.getByText(/Footage terlalu pendek: adegan 3, adegan 4/).count()) === 1 && (await lanjut.isDisabled()), JSON.stringify(m2b));
        cek('L2 adegan 4 (IMG_0795 2,48 dtk, jalan 5 ketukan) tertulis butuh 2,6 dtk, bukan cukup', /butuh 2,6 dtk/.test(await page.locator('.bpSlot[data-adegan="a4"] .bpNeed').innerText()));
      }
      await shot('2b-urutan-polos', ['Adegan 1']);
      // b2. kotak pinjaman: adegan 5 (jalan 5 ketukan) meminjam IMG_0799 (1,8 dtk) -> harus merah, lanjut mati
      for (const no of [6, 5, 4, 3, 2, 1]) {
        const tombol = page.locator(`.bpSlot[data-adegan="a${no}"]`).getByRole('button', { name: 'Kosongkan' });
        if (await tombol.count()) await tombol.click();
      }
      await isi(1, f('IMG_0799'));
      await isi(2, f('DJI_0023'));
      await isi(3, f('konten-ai-1'));
      await pakai(4, 3);
      await pakai(5, 1);
      await pakai(6, 2);
      if ((await merah()).length > 0 || (await page.locator('.bpNeed').allInnerTexts()).some((t) => /cukup panjang/.test(t))) {
        const m2 = await merah();
        cek('L2 kotak pinjaman: adegan 5 meminjam footage 1,8 dtk -> tepat 1 kotak merah (adegan 5), lanjut mati', JSON.stringify(m2) === '[5]' && (await lanjut.isDisabled()), JSON.stringify(m2));
        await shot('2b2-pinjaman-pendek', ['Adegan 5', 'Terlalu pendek']);
      } else {
        bukti.dilewati = [...(bukti.dilewati ?? []), 'UI1 L2 kotak pinjaman pendek: Chrome tidak membaca panjang footage'];
        console.log('SKIP UI1 L2 kotak pinjaman pendek');
      }
      // c. perbaiki urutan: adegan 1 IMG_0799 (1,8 dtk), 2 IMG_0795, 3 konten-ai-1, 4 DJI_0023, 5 = 3, 6 = 4
      // (kotak yang meminjam footage kotak lain ikut kosong saat yang dipinjam dikosongkan)
      for (const no of [1, 2, 3, 4, 5, 6]) {
        const tombol = page.locator(`.bpSlot[data-adegan="a${no}"]`).getByRole('button', { name: 'Kosongkan' });
        if (await tombol.count()) await tombol.click();
      }
      cek('L2 semua kotak bisa dikosongkan', (await page.getByText('Belum diisi').count()) === 6);
      await isi(1, f('IMG_0799'));
      await isi(2, f('IMG_0795'));
      await isi(3, f('konten-ai-1'));
      await isi(4, f('DJI_0023'));
      await pakai(5, 3);
      await pakai(6, 4);
      // model sendiri wajib: dicabut -> mati
      await page.getByLabel('Model sendiri').uncheck();
      cek('L2 tanpa centang "model sendiri": tombol lanjut mati (ditolak)', await lanjut.isDisabled());
      await page.getByLabel('Model sendiri').check();
      cek('L2 6 kotak terisi + model sendiri dicentang: tombol lanjut hidup', await lanjut.isEnabled());
      await shot('2c-footage-lengkap', ['Adegan 1', 'Adegan 6', 'model / kreator sendiri']);
      await lanjut.click();

      // ---- Langkah 3
      await page.getByText('Usulan otomatis · klik foto untuk ganti').first().waitFor({ timeout: 420000 });
      cek('L3 kartu produk per adegan (6)', (await page.locator('.bpSlot[data-adegan]').count()) >= 6);
      const adg2 = page.locator('.bpSlot[data-adegan="a2"]');
      await adg2.getByRole('button', { name: 'Atasan 2: Kemeja Krem' }).click();
      await adg2.locator('.bpPtab', { hasText: 'Lucy Pants' }).click();
      await adg2.getByRole('button', { name: 'Bawahan 2: Lucy Pants Ivory' }).click();
      await page.getByRole('button', { name: 'Kunci produk adegan 2' }).click();
      cek('L3 gembok adegan 2', (await page.getByText('Terkunci, tidak diganti usulan otomatis').count()) === 1);
      await page.getByRole('button', { name: /Usulkan ulang/ }).click();
      await page.waitForTimeout(300);
      cek('L3 sesudah "Usulkan ulang" produk adegan 2 (terkunci) tetap Kemeja Krem + Lucy Pants Ivory', (await adg2.getByRole('button', { name: 'Atasan 2: Kemeja Krem' }).getAttribute('aria-pressed')) === 'true' && (await adg2.getByRole('button', { name: 'Bawahan 2: Lucy Pants Ivory' }).getAttribute('aria-pressed')) === 'true');
      await page.getByLabel('Pola posisi logo').selectOption('kiri_kanan');
      const teks3 = await page.locator('body').innerText();
      cek('L3 teks penutup: video penutup 1,37 dtk dipakai 2 ketukan', /video penutup 1,37 dtk/.test(teks3) && /dipakai 2 ketukan \(1,0 dtk\)/.test(teks3), (teks3.match(/Penutup:[^\n]*\n[^\n]*/) ?? [''])[0].slice(0, 200));
      const t3 = teks3.replace(/\s+/g, ' ');
      const posisi3 = [...t3.matchAll(/Adegan (\d): (kiri|tengah|kanan)/g)].map((m) => `${m[1]}${m[2]}`);
      cek('L3 logo kiri ↔ kanan: posisi per adegan tampil bergantian', JSON.stringify(posisi3.slice(0, 6)) === JSON.stringify(['1kiri', '2kanan', '3kiri', '4kanan', '5kiri', '6kanan']), posisi3.join(','));
      await shot('3-produk', ['Adegan 1', 'Adegan 2', 'Terkunci, tidak diganti usulan otomatis', 'Penutup:', 'Pengaturan lain']);
      await page.getByRole('button', { name: /Buat gambar \(6 gambar AI\)/ }).click();

      // ---- Langkah 4
      await page.getByText('Siap dicek').waitFor({ timeout: 900000 });
      cek('L4 enam kartu sebelum/sesudah', (await page.locator('.bpBacard').count()) === 6);
      await page.getByRole('button', { name: /Putar pratinjau kasar/ }).click();
      await page.waitForTimeout(800);
      await shot('4-cek-hasil', ['Adegan 1', 'Adegan 6']);
      await page.getByRole('button', { name: /Putar pratinjau|Hentikan pratinjau/ }).click();
      await page.getByRole('button', { name: /Lanjut: setujui/ }).click();

      // ---- Langkah 5
      await page.getByRole('button', { name: /Setujui & buka di Edit/ }).waitFor({ timeout: 60000 });
      await tungguFungsi(page, () => !document.querySelector('.bpFoot button.primary')?.hasAttribute('disabled'), null, 60000);
      const durasiTeks = await page.locator('.stat', { has: page.locator('small', { hasText: /^Durasi$/ }) }).first().locator('b').innerText();
      const durasi = parseFloat(durasiTeks.replace(',', '.'));
      cek('L5 durasi draf tidak melebihi video contoh (23,43 dtk)', Number.isFinite(durasi) && durasi <= 23.43, `Durasi = "${durasiTeks}"`);
      await shot('5-setujui', ['Setujui & buka di Edit']);
      await page.getByRole('button', { name: /Setujui & buka di Edit/ }).click();
      await page.getByText('Draf sudah masuk ke Edit').waitFor({ timeout: 60000 });
      cek('L5 setujui: draf masuk ke Edit', true);
      await shot('5b-sudah-disetujui', ['Draf sudah masuk ke Edit']);

      // ---- hasil di server
      const pr = await cariProyek(call, wsRoot, ada);
      cek('UI1 proyek "Beat Spot …" dibuat oleh halaman', !!pr && !!pr.polaJid && !!pr.rakitJid, JSON.stringify(pr));
      if (pr?.polaJid && pr.rakitJid) {
        bukti.ui1 = pr;
        const uk = await ukurDraf({ wsRoot, pid: pr.pid, polaJid: pr.polaJid, outfitJid: pr.rakitJid });
        bukti.ketepatan.ui_timeline = { maks_selisih_ms: uk.maks_selisih_ms, batas_ms: uk.frame_ms, jumlah_titik: uk.jumlah_titik };
        cek('UI1 draf dari halaman: semua potongan di ketukan (selisih <= 1 frame)', uk.maks_selisih_ms !== null && uk.maks_selisih_ms <= uk.frame_ms, `maks ${uk.maks_selisih_ms} ms / ${uk.jumlah_titik} titik`);
        cek('UI1 logo kiri ↔ kanan: posisi per adegan bergantian', JSON.stringify(uk.logo.posisi) === '["kiri","kanan","kiri","kanan","kiri","kanan"]', JSON.stringify(uk.logo.posisi));
        const oj = bacaJson(path.join(jobDir(wsRoot, pr.pid, pr.rakitJid), 'out', 'outfit.json'));
        const it2 = oj.items.find((x) => x.adegan === 'a2');
        cek('UI1 adegan 2 memakai produk yang dikunci tim (Kemeja Krem, Lucy Pants Ivory)', it2?.look?.atasan?.id === 'kemeja/krem' && it2?.look?.bawahan?.id === 'lucy-pants/ivory' && it2.terkunci === true, JSON.stringify(it2?.look));
        const prompt2 = ai.state.gambar[adaGambar0 + 1]?.prompt ?? '';
        cek('UI1 perintah gambar adegan 2 menyebut produk terkunci', /krem/i.test(prompt2) && /ivory/i.test(prompt2), prompt2.slice(0, 160));
        cek('UI1 gambar AI dibuat sebanyak 6 (satu per adegan ganti baju)', ai.state.gambar.length - adaGambar0 === 6, String(ai.state.gambar.length - adaGambar0));
        // ---- Draf di Edit
        await page.getByRole('navigation', { name: 'Navigasi utama' }).getByRole('button', { name: /^2\. Edit$/ }).click();
        await page.getByRole('heading', { name: pr.nama }).waitFor({ timeout: 30000 }).catch(async () => {
          await page.getByRole('button', { name: new RegExp(pr.nama.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click();
          await page.getByRole('heading', { name: pr.nama }).waitFor({ timeout: 30000 });
        });
        await page.locator('.track[data-kind="video"] .clip').first().waitFor({ timeout: 30000 });
        cek('UI1 Edit: timeline berisi 13 klip video dan 6 klip logo', (await page.locator('.track[data-kind="video"] .clip').count()) === 13 && (await page.locator('.track[data-kind="overlay"] .clip').count()) === 6, `${await page.locator('.track[data-kind="video"] .clip').count()} / ${await page.locator('.track[data-kind="overlay"] .clip').count()}`);
        await page.waitForTimeout(800);
        await page.screenshot({ path: path.join(here, 'e2e-ui-1-6-draf-di-edit.png') });
      }
      cek('UI1 tidak ada galat konsol / permintaan gagal tak terduga', errors.length === 0 && respons.length === 0, `${errors.join(' | ').slice(0, 200)} ${respons.join(',')}`);
      await ctx.close();
    }

    // =============================================================================================== UI-2 tanpa AI
    {
      const errs = [];
      const { ctx, page, respons } = await bukaHalaman(browser, server, errs);
      const shot = buatPemotret(page, '2', check);
      const sebelum = ai.state.teks.length;
      await page.locator('input[aria-label="Video contoh"]').setInputFiles(bahan.contoh);
      await page.getByLabel('Cek juga dengan AI').uncheck();
      await page.getByRole('button', { name: 'Baca video contoh' }).click();
      await page.getByText(/AI tidak memeriksa/).first().waitFor({ timeout: 420000 });
      await page.getByRole('group', { name: 'Garis waktu pola' }).waitFor({ timeout: 20000 });
      check('UI2 tanpa AI: enam adegan tetap terbaca', (await page.locator('table[aria-label="Pola per adegan"] tbody tr').count()) === 6);
      check('UI2 tanpa AI: tidak ada panggilan ke AI', ai.state.teks.length === sebelum, String(ai.state.teks.length - sebelum));
      await shot('2-tanpa-ai', ['AI tidak memeriksa']);
      const lanjutBtn = page.getByRole('button', { name: /Lanjut: isi footage/ });
      check('UI2 tanpa AI: tombol lanjut hidup, alur jalan ke langkah 2', await lanjutBtn.isEnabled());
      await lanjutBtn.click();
      await page.getByText('Klik atau seret footage').first().waitFor();
      check('UI2 langkah 2 terbuka (enam kotak adegan)', (await page.locator('.bpSlot[data-adegan]').count()) === 6);
      check('UI2 tanpa galat konsol', errs.length === 0 && respons.length === 0, `${errs.join(' | ').slice(0, 200)} ${respons.join(',')}`);
      await ctx.close();
    }

    // =============================================================================================== UI-3 pola lama
    {
      const errs = [];
      const { ctx, page, respons } = await bukaHalaman(browser, server, errs);
      const shot = buatPemotret(page, '3', check);
      const sebelum = ai.state.gambar.length;
      await page.locator('select[aria-label="Pola tersimpan"]').selectOption({ value: 'lama-444' });
      await page.getByText('Pola 4-4-4 (lama):').waitFor({ timeout: 15000 });
      await page.locator('input[aria-label="Video contoh"]').setInputFiles(bahan.contoh);
      await page.locator('select[aria-label="Jumlah footage pola lama"]').selectOption('2');
      await page.getByRole('button', { name: /Pakai sebagai sound/ }).click();
      await page.getByRole('button', { name: /Sound dipakai/ }).waitFor({ timeout: 120000 });
      check('UI3 pola lama: sound dipakai, 2 footage', true);
      await shot('1-pola-lama', ['Pola 4-4-4 (lama):']);
      await page.getByRole('button', { name: /Lanjut: isi footage/ }).click();
      await page.getByText('Klik atau seret footage').first().waitFor();
      check('UI3 pola lama: dua kotak footage', (await page.locator('.bpSlot[data-adegan]').count()) === 2);
      const f = (n) => bahan.footage.find((x) => path.basename(x).startsWith(n));
      for (const [no, nama] of [[1, 'konten-ai-1'], [2, 'DJI_0023']]) {
        await page.locator(`input[aria-label="Footage adegan ${no}"]`).setInputFiles(f(nama));
        await page.locator(`.bpSlot[data-adegan="a${no}"] .bpNeed`).filter({ hasText: /cukup panjang|dipilih/ }).waitFor({ timeout: 30000 });
      }
      await page.getByLabel('Model sendiri').check();
      await page.getByRole('button', { name: /Lanjut: pilih produk/ }).click();
      await page.getByRole('button', { name: /Buat gambar \(2 gambar AI\)/ }).waitFor({ timeout: 60000 });
      await shot('2-produk-lama', ['Pola lama 4-4-4']);
      await page.getByRole('button', { name: /Buat gambar \(2 gambar AI\)/ }).click();
      await page.getByText('Siap dicek').waitFor({ timeout: 900000 });
      const kartuLama = page.locator('section[aria-label="Cek sebelum dan sesudah"] [aria-label^="Footage "]');
      check('UI3 pola lama: dua kartu sebelum/sesudah, dua gambar AI', (await kartuLama.count()) === 2 && ai.state.gambar.length - sebelum === 2, `${await kartuLama.count()} kartu, ${ai.state.gambar.length - sebelum} gambar`);
      await page.getByRole('button', { name: /Terapkan ke timeline/ }).waitFor({ timeout: 90000 });
      await page.waitForTimeout(1500);
      await shot('3-cek-hasil-lama', ['Siap dicek']);
      await page.getByRole('button', { name: /Terapkan ke timeline/ }).click();
      await page.getByText(/Draf masuk ke timeline/).waitFor({ timeout: 60000 });
      check('UI3 pola lama: draf masuk ke timeline', true);
      check('UI3 tanpa galat konsol', errs.length === 0 && respons.length === 0, `${errs.join(' | ').slice(0, 200)} ${respons.join(',')}`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  void core;
  void fsp;
  void log;
}
