// Putaran 7 (perbaikan putaran 6): gambar adegan dibuat ulang tapi belum disetujui -> petunjuk langkah 6, 7, 8 saling cocok.
import { buka } from './lib.mjs';
const s = await buka();
const { page, shot, api, teks } = s;
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const v0 = (await api('GET', U)).body.proyek;
  console.log('potongan', v0.potongan.map((p) => `${p.variasi_id}/${p.kunci}:${p.status}:av${p.adegan_versi}`).join(' '));
  const a0 = v0.adegan.find((a) => a.variasi_id === 'v1' && a.kunci === 'a1');
  const pr = await api('POST', `${U}/adegan/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] });
  console.log('perkiraan', pr.status, JSON.stringify(pr.body).slice(0, 160));
  const b = await api('POST', `${U}/adegan/buat`, { item: [{ variasi_id: 'v1', kunci: 'a1' }], token: pr.body.perkiraan?.token });
  console.log('buat', b.status);
  await page.waitForTimeout(9000);
  const v1 = (await api('GET', U)).body.proyek;
  const a1 = v1.adegan.find((a) => a.variasi_id === 'v1' && a.kunci === 'a1');
  console.log('adegan v1/a1', a0.gambar.versi, '->', a1.gambar.versi, a1.keputusan, a1.gambar.status);
  const g = await api('POST', `${U}/gerak/perkiraan`, {});
  console.log('gerak/perkiraan', g.status, JSON.stringify(g.body).slice(0, 220));
  await page.reload();
  await page.waitForTimeout(1500);
  await page.evaluate(() => (window.location.hash = '#/transfer'));
  await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(0).click();
  await page.locator('select').first().selectOption(P);
  await page.waitForTimeout(1500);
  for (const n of [6, 7, 8]) {
    await page.locator('.mt2Nav button').nth(n - 1).click();
    await page.waitForTimeout(2500);
    await shot(`p7-langkah${n}-gambar-diganti-belum-disetujui`);
    const t = await teks();
    console.log(`L${n}`, JSON.stringify({ semuaSelesai: t.includes('Semua potongan sudah selesai'), kodeA1: /V1\/a1/.test(t), langkah5: t.includes('langkah 5'), progres: (t.match(/\d+ dari \d+ selesai[^\n]*/) ?? [''])[0] }));
  }
  console.log('ERR', s.errors);
} finally { await s.browser?.close?.(); process.exit(0); }
