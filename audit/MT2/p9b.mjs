// Putaran 9 (audit): sesudah server mulai ulang di tengah Ulang; catatan batal sesudah Setujui lagi; hapus karakter / lokasi
// yang dipakai (termasuk lokasi yang baru dilepas centangnya); batas biaya; semua langkah + Kunci API di HP 375px.
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
const dialogs = [];
page.on('dialog', (d) => { dialogs.push(d.message()); void d.accept(); });
const galat = () => page.evaluate(() => [...document.querySelectorAll('.notice.error, .notice.bad, [role="alert"]')].map((e) => e.innerText.trim()).filter(Boolean));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const proyek = async () => (await api('GET', U)).body.proyek;
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);

  // ---------- sesudah mulai ulang
  await nav(7);
  console.log('R kartu v2/a2:\n', await page.locator('[data-potongan="v2/a2"]').innerText().catch(() => '?'));
  await shot('p9-D1-langkah7-sesudah-server-mulai-ulang');
  // Setujui lagi v1/a2: apakah catatan "dibatalkan" tetap ada?
  await page.getByRole('button', { name: 'Setujui V1 potongan 2' }).click();
  await page.waitForTimeout(2000);
  console.log('R kartu v1/a2 sesudah Setujui lagi:\n', await page.locator('[data-potongan="v1/a2"]').innerText().catch(() => '?'));
  await nav(6);
  console.log('R langkah6:\n', (await teks()).slice(0, 900));
  await shot('p9-D2-langkah6-catatan-tetap');

  // ---------- hapus karakter yang dipakai
  await nav(2);
  const hk = page.getByRole('button', { name: /Hapus karakter/ });
  console.log('K tombol aktif?', await hk.isEnabled(), 'title', await hk.getAttribute('title'));
  await shot('p9-E1-hapus-karakter-dipakai', false);

  // ---------- lokasi: unggah foto sendiri (gratis), centang, muat ulang, lepas centang, lihat tombol hapus
  await nav(3);
  const pust = (await api('GET', `/api/mt2/brand/${(await proyek()).inti.brand_id}/lokasi`)).body.pustaka;
  console.log('L pustaka', JSON.stringify(pust.lokasi.map((l) => [l.lokasi_id, l.nama, l.gambar.status, l.dipakai])));
  console.log('L lokasi_ids proyek', JSON.stringify((await proyek()).inti.lokasi_ids));
  const tombolUnggah = page.getByRole('button', { name: /Upload foto lokasi sendiri|foto lokasi sendiri/ }).first();
  console.log('L tombol unggah', await tombolUnggah.count());
  if (await tombolUnggah.count()) {
    await tombolUnggah.click();
    await page.waitForTimeout(800);
    await page.getByLabel('Nama lokasi unggahan').fill('Lokasi uji p9');
    const fc = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Pilih foto & unggah (gratis)' }).click();
    (await fc).setFiles(path.join(SCRATCH, 'fix', 'tall.png'));
    await page.waitForTimeout(2500);
  }
  await shot('p9-F0-lokasi-sesudah-unggah');
  const brandId = (await proyek()).inti.brand_id;
  const cariUji = async () => (await api('GET', `/api/mt2/brand/${brandId}/lokasi`)).body.pustaka.lokasi.find((l) => l.nama === 'Lokasi uji p9');
  const uji = await cariUji();
  console.log('L lokasi uji', JSON.stringify(uji && [uji.lokasi_id, uji.gambar.status, uji.dipakai]));
  if (uji) {
    await page.getByRole('button', { name: 'Pakai lokasi Lokasi uji p9' }).click();
    await page.waitForTimeout(2000);
    await page.reload(); await page.waitForTimeout(1500);
    await page.evaluate(() => (window.location.hash = '#/transfer')); await page.waitForTimeout(1500);
    await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
    await nav(3);
    const hapus = page.getByRole('button', { name: 'Hapus Lokasi uji p9' });
    console.log('L dicentang+muat ulang: tombol hapus aktif?', await hapus.isEnabled(), await hapus.getAttribute('title'));
    await page.getByRole('button', { name: 'Pakai lokasi Lokasi uji p9' }).click();
    await page.waitForTimeout(2500);
    console.log('L lokasi_ids sesudah lepas centang', JSON.stringify((await proyek()).inti.lokasi_ids), 'server dipakai', (await cariUji()).dipakai);
    console.log('L sesudah lepas centang: tombol hapus aktif?', await hapus.isEnabled(), await hapus.getAttribute('title'));
    await shot('p9-F1-lokasi-lepas-centang-tombol-hapus', false);
    await page.waitForTimeout(6000);
    console.log('L 6 dtk kemudian: tombol hapus aktif?', await hapus.isEnabled());
    await nav(2); await nav(3);
    console.log('L sesudah pindah langkah: tombol hapus aktif?', await hapus.isEnabled());
  }
  const hapusPakai = page.locator('[data-lokasi] button[aria-label^="Hapus "]').first();
  console.log('L lokasi dipakai: tombol', await hapusPakai.getAttribute('aria-label'), 'aktif?', await hapusPakai.isEnabled());

  // ---------- batas biaya harian
  const terpakai = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  console.log('terpakai', terpakai);
  await page.getByRole('button', { name: 'Buka Kunci API' }).click();
  await page.waitForTimeout(1000);
  await page.locator('summary', { hasText: 'Pengaturan lanjutan' }).click();
  await page.getByLabel('Batas biaya per hari').fill(String(terpakai + 1000));
  await page.getByRole('button', { name: 'Simpan batas' }).click();
  await page.waitForTimeout(1500);
  await shot('p9-G1-kunci-batas-harian');
  await page.getByRole('button', { name: /Kembali ke Motion Transfer/ }).click();
  await page.waitForTimeout(1500);
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  const box = page.locator('[aria-label="Perkiraan biaya"]').last();
  console.log('G kotak:', (await box.innerText()).replace(/\n+/g, ' | '));
  const tSetuju = box.getByRole('button', { name: /Setuju/ });
  console.log('G tombol setuju aktif?', (await tSetuju.count()) ? await tSetuju.isEnabled() : 'tidak ada');
  await shot('p9-G2-langkah7-ulang-lewat-batas', false);
  const pk = await api('POST', `${U}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] });
  const bt = await api('POST', `${U}/gerak/buat`, { item: [{ variasi_id: 'v1', kunci: 'a1' }], token: pk.body.perkiraan?.token });
  console.log('G api buat lewat batas', bt.status, JSON.stringify(bt.body).slice(0, 200));
  const k1 = (await proyek()).potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1');
  console.log('G keputusan v1/a1 sesudah (harus tetap setuju)', k1.keputusan, k1.status);
  await page.getByRole('button', { name: 'Tutup' }).click();
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: 1000 });
  await page.reload(); await page.waitForTimeout(1500);
  await page.evaluate(() => (window.location.hash = '#/transfer')); await page.waitForTimeout(1500);
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  console.log('G2 kotak sekali jalan:', (await page.locator('[aria-label="Perkiraan biaya"]').last().innerText()).replace(/\n+/g, ' | '));
  await shot('p9-G3-langkah7-lewat-batas-sekali-jalan', false);
  await page.getByRole('button', { name: 'Tutup' }).click();
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: null });

  // ---------- HP 375: semua langkah + Kunci API
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(800);
  for (let n = 1; n <= 8; n++) {
    await nav(n);
    const lebar = await page.evaluate(() => {
      const iw = window.innerWidth;
      const luber = [...document.querySelectorAll('.mt2Main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > iw + 1 || r.left < -1) && getComputedStyle(e).position !== 'fixed'; }).slice(0, 4).map((e) => `${e.tagName}.${e.className}`.slice(0, 60));
      return { sw: document.documentElement.scrollWidth, iw, luber };
    });
    console.log(`HP langkah ${n}`, JSON.stringify(lebar));
    await shot(`p9-H${n}-hp375-langkah${n}`);
  }
  await page.getByRole('button', { name: 'Buka Kunci API' }).click().catch(() => undefined);
  await page.waitForTimeout(1200);
  console.log('HP kunci sw/iw', JSON.stringify(await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])));
  await shot('p9-H9-hp375-kunci-api');
  console.log('galat', JSON.stringify(await galat()));
  console.log('dialog', JSON.stringify(dialogs));
  console.log('ERR', JSON.stringify(s.errors.filter((e) => !e.startsWith('Failed to load')), null, 1));
} catch (e) {
  console.log('GALAT', String(e).slice(0, 800));
  await shot('p9-galat-p9b', false).catch(() => undefined);
} finally {
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: null }).catch(() => undefined);
  await s.browser.close();
}
