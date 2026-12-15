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
// Istilah Inggris yang tidak boleh terlihat tim (aturan owner: bahasa sehari-hari).
const TERLARANG = /\b(undo|timeline|look|frame|IDR|BPM|end card|tagline|preset|Choose Files|No file chosen|VO dari Library|MOTION_ENGINE_ROOT)\b/i;
// Kode mesin bergaris bawah (baju_berubah, latar_tetap, dst) tidak boleh terlihat tim.
const KODE_MESIN = /\b[a-z]+_[a-z_]+\b/g;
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
    // Tombol tidak boleh melewati tepi kanan kartu / panel induknya (lolos dari cek lebar layar, tapi terlihat menonjol keluar kartu).
    const keluarKartu = await page.evaluate(() =>
      [...document.querySelectorAll('.card button, .card label, .card a, .card input, .card select, .card textarea')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          if (!(r.width > 0 && r.height > 0) || getComputedStyle(el).display === 'none') return false;
          const kartu = el.closest('.card');
          if (!kartu) return false;
          for (let p = el.parentElement; p && p !== kartu; p = p.parentElement) {
            const o = getComputedStyle(p).overflowX;
            if (o === 'auto' || o === 'scroll') return false; // wadah yang memang bisa digeser menyamping
            // wadah yang memotong diam-diam (overflow:hidden): tombol yang melewati tepi wadah itu terpotong, bukan aman
            if (o === 'hidden' && r.right > p.getBoundingClientRect().right + 1) return true;
            if (o === 'hidden') return false;
          }
          return r.right > kartu.getBoundingClientRect().right + 1;
        })
        .map((el) => `${el.tagName} "${(el.innerText || el.getAttribute('aria-label') || '').slice(0, 40)}" kanan=${Math.round(el.getBoundingClientRect().right)} kartu=${Math.round(el.closest('.card').getBoundingClientRect().right)}`),
    );
    check(`${nama} ${n} tidak ada tombol yang menonjol keluar kartu`, keluarKartu.length === 0, keluarKartu.slice(0, 4).join(' | '));
    // Keterbacaan: kalimat alasan di baris tombol tidak boleh menjadi kolom sempit (satu-dua kata per baris), dan nomor "ke-N" tidak boleh patah dari keterangannya.
    const sempit = await page.evaluate(() => {
      const hasil = [];
      for (const el of document.querySelectorAll('.bpTombolBaris > .small')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.width < 120) hasil.push(`kalimat "${(el.innerText || '').slice(0, 30)}" lebar ${Math.round(r.width)}px`);
      }
      for (const el of document.querySelectorAll('.bpUnit span')) {
        if (/^ke-\d+$/.test(el.textContent || '') && getComputedStyle(el).whiteSpace !== 'nowrap') hasil.push(`"${el.textContent}" bisa patah`);
      }
      return hasil;
    });
    check(`${nama} ${n} teks terbaca (tidak menjadi kolom sempit / angka tidak patah)`, sempit.length === 0, sempit.slice(0, 4).join(' | '));
  };
  // Semua tombol di dalam wadah yang bisa digeser menyamping (.bpScroll) harus terlihat TANPA menggeser (tim tidak tahu tabel bisa digeser).
  const terlihatTanpaGeser = async (n) => {
    const luar = await page.evaluate(() =>
      [...document.querySelectorAll('.bpScroll')].flatMap((w) => {
        const wr = w.getBoundingClientRect();
        const lebihLebar = w.scrollWidth > w.clientWidth + 1;
        const tombol = [...w.querySelectorAll('button, [role=button]')].filter((b) => b.getBoundingClientRect().width > 0 && getComputedStyle(b).display !== 'none');
        const kena = tombol.filter((b) => b.getBoundingClientRect().right > wr.right + 1 || b.getBoundingClientRect().left < wr.left - 1).map((b) => b.getAttribute('aria-label') || b.innerText);
        return [...(lebihLebar ? [`isi ${w.scrollWidth}px > wadah ${w.clientWidth}px`] : []), ...kena];
      }),
    );
    check(`${nama} ${n} tombol dan isi tabel terlihat tanpa menggeser`, luar.length === 0, luar.slice(0, 4).join(' | '));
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
  const tanpaInggris = async (n) => {
    const teks = await page.locator('body').innerText();
    const kena = teks.match(new RegExp(TERLARANG.source, 'gi')) ?? [];
    check(`${nama} ${n} tanpa istilah Inggris`, kena.length === 0, [...new Set(kena)].join(', '));
    const kode = teks.match(KODE_MESIN) ?? [];
    check(`${nama} ${n} tanpa kode mesin bergaris bawah`, kode.length === 0, [...new Set(kode)].join(', '));
  };

  // Langkah 1: sebelum ada isian, tombol nonaktif harus punya alasan yang terlihat dan title.
  const bacaAwal = page.getByRole('button', { name: 'Baca video contoh' });
  const lanjutAwal = page.getByRole('button', { name: /Lanjut: isi footage/ });
  check(`${nama} L1 tombol baca nonaktif + title + alasan terlihat`, (await bacaAwal.isDisabled()) && !!(await bacaAwal.getAttribute('title')) && /Pilih video contoh/.test(await page.getByRole('status', { name: 'Alasan belum bisa baca' }).innerText().catch(() => '')));
  check(`${nama} L1 tombol lanjut nonaktif + title + alasan terlihat`, (await lanjutAwal.isDisabled()) && !!(await lanjutAwal.getAttribute('title')) && /Baca video contoh dulu/.test(await page.getByRole('status', { name: 'Alasan belum bisa lanjut' }).innerText().catch(() => '')));
  // Skenario AI dimatikan: keterangan garis waktu tidak boleh menulis "Sistem & AI sepakat" / "Perlu dipilih".
  await page.locator('input[aria-label="Video contoh"]').setInputFiles(video);
  await page.getByLabel('Cek juga dengan AI').uncheck();
  await page.getByRole('button', { name: 'Baca video contoh' }).click();
  await page.getByText('tidak memeriksa').first().waitFor({ timeout: 20000 });
  await page.getByRole('group', { name: 'Garis waktu pola' }).waitFor();
  const tl = await page.getByRole('group', { name: 'Garis waktu pola' }).innerText();
  check(`${nama} L1 AI mati: garis waktu tanpa "Sistem & AI sepakat" dan "Perlu dipilih"`, !/Sistem & AI sepakat|Perlu dipilih/.test(tl) && /Hasil sistem \(AI tidak memeriksa\)/.test(tl), tl.replace(/\s+/g, ' ').slice(-120));
  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  await page.reload();
  await page.getByRole('tab', { name: /Ganti baju ikut video contoh/ }).waitFor();
  // Langkah 1 (alur utama, AI menyala)
  await page.locator('input[aria-label="Video contoh"]').setInputFiles(video);
  await page.getByRole('button', { name: 'Baca video contoh' }).click();
  await page.getByText('Sepakat di 6 titik ganti baju · 1 potongan lain perlu dipilih').waitFor({ timeout: 20000 });
  await page.getByRole('group', { name: 'Garis waktu pola' }).waitFor();
  check(`${nama} L1 butir kuning potongan semu`, (await page.getByRole('group', { name: 'Butir s1' }).count()) === 1);
  check(`${nama} L1 enam baris adegan`, (await page.locator('table[aria-label="Pola per adegan"] tbody tr').count()) === 6);
  await page.waitForTimeout(400);
  check(`${nama} L1 kalimat potongan semu menjelaskan pendapat AI`, /AI tidak melihat ganti baju di sini/.test(await page.locator('body').innerText()));
  await tanpaInggris('L1');
  const tinggiNama = await page.evaluate(() => [...document.querySelectorAll('.bpFileName b')].map((b) => Math.round(b.getBoundingClientRect().height)));
  check(`${nama} L1 nama file video contoh satu baris (tidak patah di tengah kata)`, tinggiNama.length === 0 || tinggiNama.every((h) => h < 24), tinggiNama.join(','));
  check(`${nama} L1 tempo satu angka di belakang koma (119,9) dan titik ganti baju dihitung dari hasil baca`, /119,9 ketukan per menit · 6 adegan · 6 titik ganti baju/.test(await page.locator('body').innerText()));
  check(`${nama} L1 pilihan AI menyebut panjang jalan`, (await page.getByLabel(/Ikut AI: 1 adegan \(jalan 5 ketukan\)/).count()) === 1);
  const tlAi = await page.getByRole('group', { name: 'Garis waktu pola' }).innerText();
  check(`${nama} L1 AI menyala: keterangan "Sistem & AI sepakat" dan "Perlu dipilih" ada`, /Sistem & AI sepakat/.test(tlAi) && /Perlu dipilih/.test(tlAi));
  const tombolGeser = await page.locator('button[aria-label^="Kurangi 1 ketukan"], button[aria-label^="Tambah 1 ketukan"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  check(`${nama} L1 label tombol geser pakai nomor adegan, bukan g1/f1`, tombolGeser.length >= 10 && tombolGeser.every((l) => /ketukan (jalan|diam) adegan \d+$/.test(l)), tombolGeser.slice(0, 3).join(' | '));
  const lencana = await page.evaluate(() => [...document.querySelectorAll('table[aria-label="Pola per adegan"] .bpPill')].filter((p) => p.offsetParent !== null).map((p) => Math.round(p.getBoundingClientRect().height)));
  check(`${nama} L1 lencana tidak patah jadi dua baris`, lencana.length > 0 && lencana.every((h) => h < 26), lencana.slice(0, 4).join(','));
  const titikTeks = await page.evaluate(() => [...document.querySelectorAll('table[aria-label="Pola per adegan"] tbody tr td:nth-child(2) .bpNow')].map((e) => Math.round(e.getBoundingClientRect().height)));
  check(`${nama} L1 waktu titik ganti tidak patah`, titikTeks.length >= 6 && titikTeks.every((h) => h < 24), titikTeks.join(','));
  check(`${nama} L1 adegan terakhir: diam dihitung otomatis (bisa lebih pendek), bukan janji angka`, /(dihitung otomatis saat disiapkan \(bisa lebih pendek supaya penutup muat\)|otomatis, bisa lebih pendek)/.test(await page.locator('body').innerText()));
  await terlihatTanpaGeser('L1');
  const sel1 = await page.locator('.bpTab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  check(`${nama} tab Beat Spot sejajar satu baris`, sel1.length === 2 && Math.abs(sel1[0] - sel1[1]) <= 1, sel1.join(','));
  const tempo1 = (await page.locator('body').innerText()).match(/([\d]+,\d) ketukan per menit · 6 adegan/)?.[1] ?? null;
  check(`${nama} L1 satuan ketukan tampil di tabel (juga di HP)`, (await page.locator('table[aria-label="Pola per adegan"] .bpUnit:visible').count()) >= 6);
  await shot('1-video-contoh', ['Waktu ganti baju', 'Simpan sebagai pola tersimpan', 'Sepakat di 6 titik ganti baju']);
  // pilih ikut sistem lalu kembali ke ikut AI
  await page.getByLabel(/Ikut sistem: dipecah jadi 2 adegan/).check();
  await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Pola per adegan"] tbody tr').length === 7);
  check(`${nama} L1 pecah jadi 7 adegan`, true);
  await page.getByLabel(/Ikut AI: 1 adegan/).check();
  await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Pola per adegan"] tbody tr').length === 6);
  // geser ±1 ketukan
  const jalan1 = await page.locator('table[aria-label="Pola per adegan"] tbody tr').first().locator('.bpNudge b').first().innerText();
  await page.getByRole('button', { name: 'Tambah 1 ketukan jalan adegan 1' }).click();
  await page.waitForFunction((v) => document.querySelector('table[aria-label="Pola per adegan"] tbody tr .bpNudge b')?.textContent !== v, jalan1);
  check(`${nama} L1 geser +1 ketukan`, true);
  await page.getByRole('button', { name: 'Kurangi 1 ketukan jalan adegan 1' }).click();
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
  const drive = page.getByRole('button', { name: 'Dari folder Google Drive' });
  check(`${nama} L2 tombol folder Drive nonaktif punya alasan (title)`, (await drive.isDisabled()) && /Tempel link folder/.test((await drive.getAttribute('title')) ?? ''));
  // Tombol lanjut nonaktif harus disertai alasan yang terlihat.
  await page.locator('input[aria-label="Isi banyak footage"]').setInputFiles(Array(3).fill(video));
  await page.getByText(/cukup panjang/).first().waitFor();
  const lanjut = page.getByRole('button', { name: /Lanjut: pilih produk/ });
  check(`${nama} L2 tombol lanjut nonaktif`, await lanjut.isDisabled());
  const alasan = await page.getByRole('status', { name: 'Alasan belum bisa lanjut' }).innerText().catch(() => '');
  check(`${nama} L2 alasan terlihat (adegan kosong + kotak model)`, /adegan 4, 5, 6 masih kosong/.test(alasan) && /model \/ kreator sendiri/.test(alasan), alasan);
  await page.locator('input[aria-label="Isi banyak footage"]').setInputFiles(Array(3).fill(video));
  await page.waitForFunction(() => document.querySelectorAll('.bpSlot[data-adegan]').length === 6);
  await page.getByLabel('Model sendiri').check();
  check(`${nama} L2 kartu file menyebut orang dicek saat disiapkan`, /cukup panjang \([\d,]+ dtk\) · orang dicek saat disiapkan/.test(await page.locator('body').innerText()));
  check(`${nama} L2 alasan hilang saat lengkap`, (await page.getByRole('status', { name: 'Alasan belum bisa lanjut' }).count()) === 0);
  await tanpaInggris('L2');
  await shot('2-footage', ['Adegan 1', 'Adegan 6']);
  await page.getByRole('button', { name: /Lanjut: pilih produk/ }).click();

  // Langkah 3
  await page.getByText('Usulan otomatis · klik foto untuk ganti').first().waitFor({ timeout: 20000 });
  check(`${nama} L3 kartu produk per adegan`, (await page.locator('.bpSlot[data-adegan]').count()) === 6);
  await page.getByRole('button', { name: 'Kunci produk adegan 2' }).click();
  check(`${nama} L3 gembok`, (await page.getByText('Terkunci, tidak diganti usulan otomatis').count()) === 1);
  await page.getByRole('button', { name: /Usulkan ulang/ }).click();
  await page.waitForTimeout(400);
  const luar = await page.evaluate(() =>
    [...document.querySelectorAll('.bpChips')].flatMap((row) => {
      const on = row.querySelector('.bpChip.on');
      if (!on) return [];
      const b = row.getBoundingClientRect();
      const o = on.getBoundingClientRect();
      return o.left < b.left - 1 || o.right > b.right + 1 ? [on.getAttribute('aria-label')] : [];
    }),
  );
  check(`${nama} L3 foto terpilih (bingkai ungu) selalu terlihat di barisnya`, luar.length === 0, luar.slice(0, 4).join(' | '));
  const jenisPenutup = await page.getByLabel('Jenis penutup').locator('option').allInnerTexts();
  check(`${nama} L3 penutup hanya video brand / tanpa (tanpa kartu foto katalog)`, JSON.stringify(jenisPenutup) === JSON.stringify(['Video penutup brand', 'Tanpa penutup']), jenisPenutup.join(' | '));
  check(`${nama} L3 keterangan logo menyebut posisi atas`, /Logo dari Brand Kit, posisi atas\./.test(await page.locator('body').innerText()));
  await page.getByText(/dipakai 2 ketukan \(1,0 dtk\)/).first().waitFor({ timeout: 8000 }).catch(() => {});
  const teks3 = await page.locator('body').innerText();
  check(`${nama} L3 teks penutup jelas`, /video penutup 1,37 dtk/.test(teks3) && /dipakai 2 ketukan \(1,0 dtk\)/.test(teks3));
  await tanpaInggris('L3');
  const sejajar = await page.evaluate(() => {
    const y = [...document.querySelectorAll('.bpSlot[data-adegan]')].filter((k) => k.querySelector('.bpChips')).map((k) => Math.round(k.querySelector('.bpChips').getBoundingClientRect().top - k.getBoundingClientRect().top));
    return { y, ok: y.every((v) => Math.abs(v - y[0]) <= 1) };
  });
  check(`${nama} L3 foto atasan sejajar di semua kartu`, sejajar.ok, sejajar.y.join(','));
  check(`${nama} L3 perkiraan biaya tanpa kode mata uang`, !/\b(IDR|USD)\b/.test(await page.locator('body').innerText()));
  check(`${nama} L3 logo dan penutup satu brand (Aysilla Factory)`, !/TOKO DEMO/i.test(await page.locator('body').innerText()));
  const nonaktif = await page.locator('nav[aria-label="Langkah"] button:disabled').evaluateAll((els) => els.map((e) => `${e.innerText.replace(/\s+/g, ' ')}=${e.getAttribute('title') || ''}`));
  check(`${nama} L3 langkah nonaktif (4 dan 5) punya alasan di title`, nonaktif.length >= 2 && nonaktif.every((t) => t.split('=')[1].length > 8), nonaktif.join(' | '));
  const terpotong = await page.evaluate(() => [...document.querySelectorAll('.bpPkLbl b')].filter((b) => b.scrollWidth > b.clientWidth + 1 || getComputedStyle(b).textOverflow === 'ellipsis').map((b) => b.innerText));
  check(`${nama} L3 nama produk + warna tidak dipotong elipsis`, terpotong.length === 0, terpotong.slice(0, 3).join(' | '));
  await shot('3-produk', ['Adegan 1', 'Adegan 2', 'Adegan 5', 'Adegan 6', 'Terkunci, tidak diganti usulan otomatis', 'Penutup:', 'Jenis penutup', 'Pengaturan lain']);
  await page.getByRole('button', { name: /Buat gambar \(6 gambar AI\)/ }).click();

  // Langkah 4
  await page.getByText('Siap dicek').waitFor({ timeout: 40000 });
  check(`${nama} L4 enam kartu sebelum/sesudah`, (await page.locator('.bpBacard').count()) === 6);
  const kartu3 = await page.locator('.bpBacard[data-adegan="a3"]').innerText();
  check(`${nama} L4 gambar "perlu dicek" dijelaskan dengan kalimat biasa`, /perlu dicek/.test(kartu3) && /baju belum berubah/.test(kartu3) && /latar ikut berubah/.test(kartu3) && !/[a-z]+_[a-z_]+|korelasi|\d,\d/.test(kartu3.replace(/Adegan \d/, '')), kartu3.replace(/\s+/g, ' ').slice(0, 160));
  await page.getByRole('button', { name: /Putar pratinjau kasar/ }).click();
  await page.waitForTimeout(700);
  await tanpaInggris('L4');
  await shot('4-cek-hasil', ['Adegan 1', 'Adegan 6']);
  await page.getByRole('button', { name: /Putar pratinjau|Hentikan pratinjau/ }).click();
  await page.getByRole('button', { name: /Lanjut: setujui/ }).click();

  // Langkah 5
  await page.getByRole('button', { name: /Setujui & buka di Edit/ }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.bpFoot button.primary')?.hasAttribute('disabled'));
  const durasiTeks = await page.locator('.stat', { has: page.locator('small', { hasText: /^Durasi$/ }) }).first().locator('b').innerText();
  const durasi = parseFloat(durasiTeks.replace(',', '.'));
  const qcKartu = () => page.locator('.stat', { has: page.locator('small', { hasText: /^Ketepatan potong$/ }) }).first().locator('b').innerText();
  const qcSebelum = await qcKartu();
  const tempo5 = (await page.locator('.stat', { has: page.locator('small', { hasText: /^Tempo$/ }) }).first().locator('b').innerText()).trim();
  check(`${nama} tempo langkah 1 dan langkah 5 sama`, !!tempo1 && tempo1 === tempo5, `${tempo1} vs ${tempo5}`);
  check(`${nama} L5 ketepatan potong terisi (bukan "–")`, qcSebelum !== '–' && qcSebelum.length > 1, qcSebelum);
  await tanpaInggris('L5');
  check(`${nama} L5 durasi tidak melebihi sound 23,43 dtk`, Number.isFinite(durasi) && durasi <= 23.43, `Durasi = "${durasiTeks}"`);
  await shot('5-setujui', ['Setujui & buka di Edit']);
  await page.getByRole('button', { name: /Setujui & buka di Edit/ }).click();
  await page.getByText('Draf sudah masuk ke Edit').waitFor();
  check(`${nama} L5 setujui`, true);
  const qcSesudah = await qcKartu();
  check(`${nama} L5 ketepatan potong sama sebelum dan sesudah setujui`, qcSesudah === qcSebelum, `${qcSebelum} -> ${qcSesudah}`);
  await tanpaInggris('L5b');
  await shot('5b-sudah-disetujui', ['Draf sudah masuk ke Edit']);

  // Tab lama
  await page.getByRole('tab', { name: /Potong di ketukan/ }).click();
  await page.getByText('Footage orang (bisa banyak video)').waitFor();
  check(`${nama} tab lama tanpa sakelar AI`, (await page.getByText('Ganti outfit (AI)').count()) === 0);
  await tanpaInggris('tab lama');
  check(`${nama} tab lama punya tombol "Pilih file" berbahasa Indonesia`, (await page.getByRole('button', { name: 'Pilih file' }).count()) >= 2);
  check(`${nama} tab lama subjudul sesuai tab`, !/Ganti baju pakai produk katalog/.test(await page.locator('header.top').innerText()));
  await shot('6-tab-potong');

  // Katalog Produk di menu Brand
  await page.goto(`${demo}#/brand/katalog`);
  await page.getByText('Kemeja').first().waitFor();
  check(`${nama} katalog tiga produk`, (await page.locator('.bpProd').count()) === 3);
  await page.getByRole('button', { name: /Tambah produk/ }).click();
  await page.getByRole('group', { name: 'Tambah produk baru' }).waitFor();
  await shot('7-katalog', ['Tambah produk baru']);
  // K2: 1 produk baru bisa ditambah tanpa menyiapkan folder: isi formulir, foto warna, simpan, muncul di katalog.
  const png = path.join(here, 'uji-foto-warna.png');
  await fsp.writeFile(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  await page.getByLabel('Jenis', { exact: true }).selectOption('bawahan');
  await page.getByLabel('Nama produk baru').fill('Rok Uji');
  await page.getByLabel('Keterangan produk baru').fill('rok panjang untuk uji');
  await page.locator('input[aria-label="Foto warna 1"]').setInputFiles(png);
  await page.getByLabel('Nama warna baru 1').fill('Sage');
  await page.getByRole('button', { name: 'Simpan produk' }).click();
  await page.getByText(/Produk "Rok Uji" tersimpan \(1 warna\)/).waitFor({ timeout: 10000 });
  check(`${nama} K2 produk baru tersimpan dan muncul di katalog (4 produk)`, (await page.locator('.bpProd').count()) === 4 && (await page.locator('.bpProd', { hasText: 'Rok Uji' }).count()) === 1);
  await fsp.rm(png, { force: true });

  check(`${nama} tanpa galat konsol`, errors.length === 0, errors.join(' | ').slice(0, 300));
  await ctx.close();
}
await jalan('desktop', { width: 1280, height: 900 });
await jalan('hp', { width: 390, height: 844 });
await jalan('hp375', { width: 375, height: 812 });
await jalan('hp360', { width: 360, height: 740 }); // HP Android umum
await browser.close();
await fsp.writeFile(path.join(here, 'hasil.json'), JSON.stringify(results, null, 1));
const gagal = results.filter((r) => !r.ok);
console.log(gagal.length ? `GAGAL ${gagal.length}` : `SEMUA LULUS (${results.length})`);
process.exit(gagal.length ? 1 : 0);
