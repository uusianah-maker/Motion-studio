// Putaran 13 (audit): langkah 8 lewat tampilan, hapus karakter/lokasi terpakai, ulang->gagal, ulang->batal, batas biaya.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { buka, ctl, EVID } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
const tunggu = async (re, ms = 60000) => {
  const akhir = Date.now() + ms;
  while (Date.now() < akhir) {
    if (re.test(await teks())) return true;
    await page.waitForTimeout(1000);
  }
  return false;
};
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);

  // A: langkah 8 gabung + unduh ZIP
  await nav(8);
  await page.getByRole('button', { name: /^Gabung semua variasi/ }).click();
  console.log('A gabung selesai?', await tunggu(/ZIP, 2 video/, 90000));
  await page.waitForTimeout(1000);
  await shot('p13-A-langkah8-hasil');
  console.log('A teks:\n', (await teks()).slice(0, 700));
  try {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: /ZIP/ }).click()]);
    const f = path.join(EVID, 'p13-hasil.zip');
    await dl.saveAs(f);
    console.log('A zip', (await fsp.stat(f)).size, dl.suggestedFilename());
  } catch (e) {
    console.log('A ZIP GAGAL', String(e).slice(0, 200));
  }

  // B: hapus karakter / lokasi yang dipakai
  const pr = (await api('GET', U)).body.proyek;
  const brand = pr.inti.brand_id;
  await nav(2);
  const hk = page.getByRole('button', { name: /Hapus karakter/ });
  console.log('B tombol hapus karakter aktif?', await hk.isEnabled(), await hk.getAttribute('title'));
  await shot('p13-B-langkah2-hapus-karakter-terpakai', false);
  const kar = (await api('GET', `/api/mt2/brand/${brand}/karakter`)).body;
  const k0 = (kar.karakter ?? [])[0];
  if (k0) console.log('B API hapus karakter', JSON.stringify(await api('POST', `/api/mt2/brand/${brand}/karakter/${k0.karakter_id}/hapus`, { revision: k0.revision })).slice(0, 300));
  await nav(3);
  const lok = pr.inti.lokasi_ids[0];
  const pus = (await api('GET', `/api/mt2/brand/${brand}/lokasi`)).body.pustaka;
  const nm = pus.lokasi.find((l) => l.lokasi_id === lok)?.nama;
  const hl = page.getByRole('button', { name: `Hapus ${nm}` });
  console.log('B tombol hapus lokasi', nm, 'aktif?', (await hl.count()) ? await hl.isEnabled() : 'tidak ada');
  console.log('B API hapus lokasi', JSON.stringify(await api('POST', `/api/mt2/brand/${brand}/lokasi/${lok}/hapus`, { revision: pus.revision })).slice(0, 300));
  await shot('p13-B-langkah3-hapus-lokasi-terpakai', false);

  // C: ulang gambar adegan -> gagal (penyedia menolak dengan pesan berisi kunci)
  await nav(5);
  await page.getByLabel('Variasi', { exact: true }).selectOption('v1');
  await page.waitForTimeout(800);
  const sebelumC = (await api('GET', U)).body.proyek.adegan.find((a) => a.variasi_id === 'v1' && a.kunci === 'a1');
  await ctl('/gagal?on=1');
  await page.getByRole('button', { name: 'Buat ulang adegan 1' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Setuju, buat ulang/ }).click();
  await page.waitForTimeout(6000);
  await ctl('/gagal?on=0');
  await shot('p13-C-langkah5-ulang-gagal');
  const tC = await teks();
  console.log('C teks:\n', tC.slice(0, 1200));
  console.log('C kunci bocor di layar?', /auditPalsu|sk-audit/.test(tC + (await page.content())));
  const sesudahC = (await api('GET', U)).body.proyek.adegan.find((a) => a.variasi_id === 'v1' && a.kunci === 'a1');
  console.log('C sebelum', JSON.stringify(sebelumC), '\nC sesudah', JSON.stringify(sesudahC));

  // D: ulang potongan -> batal
  await nav(7);
  const sebelumD = (await api('GET', U)).body.proyek.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a2');
  await page.getByRole('button', { name: 'Ulang V1 potongan 2' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Setuju, gerakkan ulang/ }).click();
  await page.waitForTimeout(1200);
  await shot('p13-D-langkah7-ulang-berjalan', false);
  const bt = page.getByRole('button', { name: 'Batalkan semua yang sedang berjalan' });
  console.log('D tombol batal ada?', await bt.count());
  if (await bt.count()) await bt.first().click();
  else console.log('D batal API', (await api('POST', `${U}/gerak/batal`, {})).status);
  await page.waitForTimeout(8000);
  await shot('p13-D-langkah7-sesudah-batal');
  const sesudahD = (await api('GET', U)).body.proyek;
  console.log('D sebelum', JSON.stringify(sebelumD), '\nD sesudah', JSON.stringify(sesudahD.potongan.find((p) => p.variasi_id === 'v1' && p.kunci === 'a2')));
  console.log('D hasil', JSON.stringify(sesudahD.hasil.map((h) => [h.variasi_id, h.status])));
  console.log('D teks:\n', (await teks()).slice(0, 900));

  // E: batas biaya harian
  const slot = (await api('GET', '/api/ai/mt2-slot')).body;
  console.log('E terpakai', JSON.stringify(slot.hari_ini));
  console.log('E set batas', (await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: slot.hari_ini.terpakai + 100, batas_permintaan: null })).status);
  await nav(5);
  await page.getByLabel('Variasi', { exact: true }).selectOption('v2');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Buat ulang adegan 2' }).click();
  await page.waitForTimeout(2500);
  const box = page.locator('[aria-label="Perkiraan biaya"]').last();
  console.log('E kotak:', (await box.innerText()).replace(/\n+/g, ' | '));
  const st = box.getByRole('button', { name: /Setuju/ });
  console.log('E setuju aktif?', (await st.count()) ? await st.isEnabled() : 'tidak ada');
  await shot('p13-E-langkah5-batas-biaya', false);
  await api('POST', '/api/ai/mt2-slot/batas', { batas_harian: null, batas_permintaan: null });
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
