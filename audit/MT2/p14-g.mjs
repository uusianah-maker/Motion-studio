// Putaran 14 (audit): hapus karakter/lokasi terpakai lewat API, lalu buang produk saat gambar adegan variasinya SEDANG dibuat.
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const s = await buka();
const { page, shot, api, teks } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1500));
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  let pr = (await api('GET', U)).body.proyek;
  const brand = pr.inti.brand_id;
  const k0 = (await api('GET', `/api/mt2/brand/${brand}/karakter`)).body.karakter[0];
  console.log('B API hapus karakter', JSON.stringify(await api('POST', `/api/mt2/brand/${brand}/karakter/${k0.karakter_id}/hapus`, { expected_revision: k0.revision })).slice(0, 300));
  const pus = (await api('GET', `/api/mt2/brand/${brand}/lokasi`)).body.pustaka;
  console.log('B API hapus lokasi', JSON.stringify(await api('POST', `/api/mt2/brand/${brand}/lokasi/${pr.inti.lokasi_ids[0]}/hapus`, { expected_revision: pus.revision })).slice(0, 300));

  // G: produk ketiga + variasi manual v3, lalu buang produk itu saat gambar adegan v3 sedang dibuat
  await nav(1);
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  await nav(4);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Upload produk/ }).click()]);
  await fc.setFiles(path.join(SCRATCH, 'fix', 'tall.png'));
  await page.waitForTimeout(3000);
  pr = (await api('GET', U)).body.proyek;
  const baru = pr.produk.find((p) => !pr.variasi.some((v) => [v.atasan_id, v.bawahan_id, v.lain_id].includes(p.produk_id)));
  console.log('G produk baru', baru.produk_id, baru.nama, baru.jenis);
  if (baru.jenis !== 'atasan') pr = (await api('POST', `${U}/produk/${baru.produk_id}/atur`, { jenis: 'atasan' })).body.proyek;
  const v1 = pr.variasi[0];
  const rows = [...pr.variasi.map((v) => ({ variasi_id: v.variasi_id, karakter_id: v.karakter_id, atasan_id: v.atasan_id, bawahan_id: v.bawahan_id, lain_id: v.lain_id, lokasi_id: v.lokasi_id, aktif: v.aktif })), { karakter_id: v1.karakter_id, atasan_id: baru.produk_id, bawahan_id: v1.bawahan_id, lain_id: null, lokasi_id: v1.lokasi_id, aktif: true }];
  const sv = await api('POST', `${U}/variasi`, { variasi: rows });
  console.log('G simpan variasi', sv.status, JSON.stringify(sv.body.proyek?.variasi?.map((v) => [v.variasi_id, v.atasan_id, v.aktif, v.asal])));
  const v3 = sv.body.proyek.variasi.find((v) => v.atasan_id === baru.produk_id).variasi_id;
  const terpakai0 = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  const pk = await api('POST', `${U}/adegan/perkiraan`, { variasi_ids: [v3] });
  console.log('G perkiraan', pk.status, JSON.stringify(pk.body).slice(0, 200));
  const bt = await api('POST', `${U}/adegan/buat`, { variasi_ids: [v3], token: pk.body.perkiraan.token });
  console.log('G buat', bt.status);
  await page.waitForTimeout(300);
  const tengah = (await api('GET', U)).body.proyek;
  console.log('G adegan v3 saat dibuat', JSON.stringify(tengah.adegan.filter((a) => a.variasi_id === v3).map((a) => [a.kunci, a.gambar.status])));
  const hp = await api('POST', `${U}/produk/${baru.produk_id}/hapus`, {});
  console.log('G buang produk saat gambar sedang dibuat ->', hp.status, JSON.stringify(hp.body).slice(0, 300));
  await page.waitForTimeout(8000);
  const akhir = (await api('GET', U)).body.proyek;
  console.log('G variasi sesudah', JSON.stringify(akhir.variasi.map((v) => [v.variasi_id, v.atasan_id, v.aktif])));
  console.log('G adegan v3 sesudah', JSON.stringify(akhir.adegan.filter((a) => a.variasi_id === v3).map((a) => [a.kunci, a.gambar.status, a.gambar.alasan])));
  console.log('G tugas v3', JSON.stringify(akhir.tugas.filter((t) => String(t.sasaran).startsWith(`${v3}/`)).map((t) => [t.sasaran, t.state, t.alasan])));
  const terpakai1 = (await api('GET', '/api/ai/mt2-slot')).body.hari_ini.terpakai;
  console.log('G biaya terpakai sebelum/sesudah', terpakai0, terpakai1);
  await nav(5);
  await page.waitForTimeout(1500);
  await shot('p14-G-langkah5-sesudah-buang-produk');
  console.log('G langkah5:\n', (await teks()).slice(0, 900));
  await nav(4);
  await shot('p14-G-langkah4-sesudah-buang-produk');
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
