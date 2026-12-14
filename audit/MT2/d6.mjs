// Step 8 (join, download), HP 375px, then API probes: confirmation bypass, double-use race, 12 cap, key leak in error.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { buka, ctl, EVID } from './lib.mjs';

const s = await buka();
const { page, shot, teks, api } = s;
const nav = (n) => page.locator('.mt2Nav button').nth(n - 1).click().then(() => page.waitForTimeout(1200));
try {
  await nav(1);
  const sel = page.locator('select').first();
  const pid = (await sel.evaluate((e) => [...e.options].map((o) => o.value))).find((v) => v.startsWith('mt2-'));
  await sel.selectOption(pid);
  await page.waitForTimeout(2000);

  await nav(8);
  await page.getByRole('button', { name: /^Gabung semua variasi/ }).click();
  await page.waitForTimeout(4000);
  await shot('26a-langkah8-menggabung');
  for (let i = 0; i < 40 && !/ZIP, 2 video/.test(await teks()); i++) await page.waitForTimeout(1500);
  await page.waitForTimeout(1500);
  await shot('27-langkah8-hasil');
  console.log('STEP8 after:\n', await teks());
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: /ZIP/ }).click()]);
  const f = path.join(EVID, 'hasil.zip');
  await dl.saveAs(f);
  console.log('zip', (await fsp.stat(f)).size, dl.suggestedFilename());

  // ---------------- API probes
  // (a) paid step without token
  console.log('A buat tanpa token', JSON.stringify(await api('POST', `/api/mt2/proyek/${pid}/gerak/buat`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] })));
  // ask redo of v1/a1 in QC then estimate
  console.log('A2 qc ulang', (await api('POST', `/api/mt2/proyek/${pid}/qc/v1/a1/putuskan`, { keputusan: 'ulang' })).status);
  const p = await api('POST', `/api/mt2/proyek/${pid}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] });
  console.log('A3 perkiraan', p.status, JSON.stringify(p.body).slice(0, 300));
  const token = p.body.perkiraan?.token;
  // (b) same token twice, at the same time
  const dua = await page.evaluate(
    async ({ pid, token, tok }) => {
      const kirim = () => fetch(`/api/mt2/proyek/${pid}/gerak/buat`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ item: [{ variasi_id: 'v1', kunci: 'a1' }], token }) }).then(async (r) => ({ status: r.status, body: (await r.text()).slice(0, 300) }));
      return Promise.all([kirim(), kirim()]);
    },
    { pid, token, tok: s.token },
  );
  console.log('B token dipakai 2x bersamaan', JSON.stringify(dua));
  await page.waitForTimeout(1500);
  const tg = (await api('GET', `/api/mt2/tugas?project_id=${pid}`)).body.tugas.filter((t) => t.jenis === 'gerak' && t.sasaran === 'v1/a1');
  console.log('B tugas gerak v1/a1', JSON.stringify(tg.map((t) => [t.tugas_id, t.state])));
  await page.waitForTimeout(15000);

  // (c) 13 active variations
  const pr = (await api('GET', `/api/mt2/proyek/${pid}`)).body.proyek;
  const base = pr.variasi[0];
  const rows = Array.from({ length: 13 }, (_, i) => ({ karakter_id: base.karakter_id, atasan_id: base.atasan_id, bawahan_id: base.bawahan_id, lokasi_id: base.lokasi_id, aktif: true, ...(i < 2 ? { variasi_id: pr.variasi[i].variasi_id } : {}) }));
  console.log('C 13 variasi', JSON.stringify(await api('POST', `/api/mt2/proyek/${pid}/variasi`, { variasi: rows })).slice(0, 300));
  console.log('C2 susun jumlah 13', JSON.stringify(await api('POST', `/api/mt2/proyek/${pid}/variasi/susun`, { jumlah: 13 })).slice(0, 300));

  // (d) provider error echoing the key → must not reach the user
  await ctl('/gagal?on=1');
  const lk = await api('POST', `/api/mt2/brand/${pr.inti.brand_id}/lokasi/perkiraan`, { preset_ids: ['kafe'] });
  console.log('D perkiraan lokasi', lk.status, JSON.stringify(lk.body).slice(0, 300));
  if (lk.body.perkiraan) {
    const bt = await api('POST', `/api/mt2/brand/${pr.inti.brand_id}/lokasi/buat`, { preset_ids: ['kafe'], token: lk.body.perkiraan.token });
    console.log('D buat', bt.status);
    await page.waitForTimeout(5000);
    const pus = await api('GET', `/api/mt2/brand/${pr.inti.brand_id}/lokasi`);
    const kafe = pus.body.pustaka.lokasi.find((l) => /kafe/i.test(l.nama));
    console.log('D alasan gagal kafe =', JSON.stringify(kafe?.gambar));
    console.log('D key leak in API?', JSON.stringify(pus.body).includes('auditPalsu'));
  }
  await ctl('/gagal?on=0');

  // HP 375
  await page.setViewportSize({ width: 375, height: 812 });
  for (let i = 1; i <= 8; i++) {
    await page.locator('.mt2Nav button').nth(i - 1).click();
    await page.waitForTimeout(1500);
    console.log(`HP langkah ${i}`, JSON.stringify(await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, nav: document.querySelector('.mt2Nav')?.getBoundingClientRect().height }))));
    await shot(`hp-375-langkah${i}`);
  }
  await page.getByRole('button', { name: 'Buka Kunci API' }).click();
  await page.waitForTimeout(800);
  await shot('hp-375-kunci-api');
  console.log('ERR', JSON.stringify(s.errors, null, 1));
} finally {
  await s.browser.close();
}
