// Putaran 16: hapus karakter/lokasi yang dipakai lewat API dengan body yang benar.
import { buka } from './lib.mjs';
const s = await buka();
const { api } = s;
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const pr = (await api('GET', `/api/mt2/proyek/${P}`)).body.proyek;
  const brand = pr.inti.brand_id;
  const kar = (await api('GET', `/api/mt2/brand/${brand}/karakter`)).body;
  const k0 = (kar.karakter ?? [])[0];
  console.log('B karakter', JSON.stringify(await api('POST', `/api/mt2/brand/${brand}/karakter/${k0.karakter_id}/hapus`, { expected_revision: k0.revision ?? kar.revision })).slice(0, 300));
  const pus = (await api('GET', `/api/mt2/brand/${brand}/lokasi`)).body.pustaka;
  console.log('B lokasi', JSON.stringify(await api('POST', `/api/mt2/brand/${brand}/lokasi/${pr.inti.lokasi_ids[0]}/hapus`, { expected_revision: pus.revision })).slice(0, 300));
} finally { await s.browser.close(); }
