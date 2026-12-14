// Putaran 8 (audit): hapus karakter / lokasi yang dipakai, batas biaya harian & sekali jalan, Ulang di HP 375px.
import { buka } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
const dialogs = [];
page.on('dialog', (d) => { dialogs.push(d.message()); void d.accept(); });
const galat = () => page.evaluate(() => [...document.querySelectorAll('.notice.error, .notice.bad, [role="alert"]')].map((e) => e.innerText.trim()).filter(Boolean));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);

  // ---------- hapus karakter yang dipakai
  await nav(2);
  const hk = page.getByRole('button', { name: /Hapus karakter/ });
  console.log('K tombol aktif?', await hk.isEnabled(), 'title', await hk.getAttribute('title'));
  if (await hk.isEnabled()) await hk.click();
  await page.waitForTimeout(2000);
  console.log('K dialog', JSON.stringify(dialogs));
  console.log('K galat', JSON.stringify(await galat()));
  await shot('p8-C1-hapus-karakter-dipakai');
  const k = (await api('GET', U)).body.proyek;
  console.log('K karakter masih di proyek?', k.inti.karakter_id);

  // ---------- hapus lokasi yang dipakai
  await nav(3);
  const hapusL = page.getByRole('button', { name: /^Hapus / }).first();
  console.log('L tombol', await hapusL.getAttribute('aria-label'));
  console.log('L tombol aktif?', await hapusL.isEnabled(), 'title', await hapusL.getAttribute('title'));
  if (await hapusL.isEnabled()) await hapusL.click();
  await page.waitForTimeout(2000);
  console.log('L dialog', JSON.stringify(dialogs.slice(1)));
  console.log('L galat', JSON.stringify(await galat()));
  await shot('p8-C2-hapus-lokasi-dipakai');

  // ---------- batas biaya
  const terpakai = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  console.log('terpakai', terpakai);
  await page.getByRole('button', { name: 'Buka Kunci API' }).click().catch(async () => page.getByRole('button', { name: /Kunci API/ }).first().click());
  await page.waitForTimeout(1000);
  await page.locator('summary', { hasText: 'Pengaturan lanjutan' }).click();
  await page.getByLabel('Batas biaya per hari').fill(String(terpakai + 1000));
  await page.getByRole('button', { name: 'Simpan batas' }).click();
  await page.waitForTimeout(1500);
  await shot('p8-D1-kunci-batas-harian');
  console.log('D kunci teks:\n', (await teks()).slice(-900));
  await page.getByRole('button', { name: /Kembali ke Motion Transfer/ }).click();
  await page.waitForTimeout(1500);
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  const box = page.locator('[aria-label="Perkiraan biaya"]').last();
  console.log('D kotak:', (await box.innerText()).replace(/\n+/g, ' | '));
  const tSetuju = box.getByRole('button', { name: /Setuju/ });
  console.log('D tombol setuju aktif?', (await tSetuju.count()) ? await tSetuju.isEnabled() : 'tidak ada');
  await shot('p8-D2-langkah7-ulang-lewat-batas', false);
  // paksa lewat API (tanpa tampilan): harus ditolak
  const pk = await api('POST', `${U}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] });
  const bt = await api('POST', `${U}/gerak/buat`, { item: [{ variasi_id: 'v1', kunci: 'a1' }], token: pk.body.perkiraan?.token });
  console.log('D api buat lewat batas', bt.status, JSON.stringify(bt.body).slice(0, 200));
  const k1 = (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1');
  console.log('D keputusan v1/a1 sesudah (harus tetap)', k1.keputusan, k1.status);
  await page.getByRole('button', { name: 'Tutup' }).click();

  // batas sekali jalan
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: 1000 }).then((r) => console.log('E simpan batas sekali jalan (api)', r.status, JSON.stringify(r.body).slice(0, 160)));
  await page.reload(); await page.waitForTimeout(1500);
  await page.evaluate(() => (window.location.hash = '#/transfer')); await page.waitForTimeout(1500);
  await nav(1); await page.locator('select').first().selectOption(P); await page.waitForTimeout(1500);
  await nav(7);
  await page.getByRole('button', { name: 'Ulang V1 potongan 1' }).click();
  await page.waitForTimeout(2500);
  console.log('E kotak:', (await page.locator('[aria-label="Perkiraan biaya"]').last().innerText()).replace(/\n+/g, ' | '));
  await shot('p8-E1-langkah7-lewat-batas-sekali-jalan', false);
  await page.getByRole('button', { name: 'Tutup' }).click();

  // ---------- HP 375: kotak Ulang
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Ulang V2 potongan 2' }).click();
  await page.waitForTimeout(2500);
  const r = await page.evaluate(() => { const e = [...document.querySelectorAll('[aria-label="Perkiraan biaya"]')].pop(); const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), sw: document.documentElement.scrollWidth, iw: window.innerWidth }; });
  console.log('HP kotak', JSON.stringify(r));
  await shot('p8-F1-hp375-langkah7-kotak-ulang', false);
  await page.getByRole('button', { name: 'Tutup' }).click();
  await page.getByRole('button', { name: 'Buka Kunci API' }).click().catch(() => undefined);
  await page.waitForTimeout(1200);
  console.log('HP kunci sw/iw', JSON.stringify(await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])));
  await shot('p8-F2-hp375-kunci-api');
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} catch (e) {
  console.log('GALAT', String(e).slice(0, 600));
  await shot('p8-galat-p8d', false).catch(() => undefined);
} finally {
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: null }).catch(() => undefined);
  await s.browser.close();
}
